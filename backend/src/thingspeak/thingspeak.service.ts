import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertsService } from '../alerts/alerts.service.js';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertTalhaoRecebeLeituras } from '../lotes/ingestao-talhao.js';
import { Prisma } from '../generated/prisma/client.js';
import { isISO8601 } from 'class-validator';

@Injectable()
export class ThingspeakService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly alerts: AlertsService,
  ) {}
  private configuracao(nome: string): string {
    const valor = this.config.get<string>(nome);
    if (typeof valor !== 'string' || !valor.trim()) throw new ServiceUnavailableException(`Configure ${nome}`);
    return valor.trim();
  }

  private canal(): string {
    const canal = this.configuracao('THINGSPEAK_CHANNEL_ID');
    if (!/^[1-9]\d*$/.test(canal) || !Number.isSafeInteger(Number(canal))) throw new ServiceUnavailableException('Configure THINGSPEAK_CHANNEL_ID com identificador válido');
    return canal;
  }

  async enviarDados(temperatura: number, umidade: number, umidadeSolo?: number, luminosidade?: number, precipitacao?: number) {
    const channelId = this.canal();
    const writeApiKey = this.configuracao('THINGSPEAK_WRITE_API_KEY');
    for (const [nome, valor, max] of [
      ['umidadeSolo', umidadeSolo, 100],
      ['luminosidade', luminosidade, Infinity],
      ['precipitacao', precipitacao, Infinity],
    ] as const) {
      if (valor !== undefined && (!Number.isFinite(valor) || valor < 0 || valor > max)) {
        throw new BadRequestException(`${nome} inválida`);
      }
    }
    if (!Number.isFinite(temperatura) || temperatura < -50 || temperatura > 65 || !Number.isFinite(umidade) || umidade < 0 || umidade > 100) throw new BadRequestException('Temperatura ou umidade inválida');

    const resposta = await axios.get('https://api.thingspeak.com/update', {
      timeout: 10000,
      params: {
        api_key: writeApiKey,
        field1: temperatura,
        field2: umidade,
        ...(umidadeSolo === undefined ? {} : { field3: umidadeSolo }),
        ...(luminosidade === undefined ? {} : { field4: luminosidade }),
        ...(precipitacao === undefined ? {} : { field5: precipitacao }),
      },
    });

    return {
      channelId,
      respostaThingSpeak: resposta.data,
      temperatura,
      umidade,
      ...(umidadeSolo === undefined ? {} : { umidadeSolo }),
      ...(luminosidade === undefined ? {} : { luminosidade }),
      ...(precipitacao === undefined ? {} : { precipitacao }),
    };
  }

  async buscarDados() {
    const channelId = this.canal();
    const readApiKey = this.configuracao('THINGSPEAK_READ_API_KEY');

    const resposta = await axios.get(
      `https://api.thingspeak.com/channels/${channelId}/feeds.json`,
      {
        timeout: 10000,
        params: {
          api_key: readApiKey,
          results: 1,
        },
      },
    );

    return resposta.data;
  }

  async listarDispositivos() {
    return this.prisma.dispositivo.findMany();
  }

  async salvarUltimaMedicao() {
    const raw = this.config.get<string>('THINGSPEAK_SENSOR_ID');
    if (
      !raw ||
      !/^\d+$/.test(raw) ||
      !Number.isSafeInteger(Number(raw)) ||
      Number(raw) < 1 || Number(raw) > 2147483647
    )
      throw new ServiceUnavailableException(
        'Configure THINGSPEAK_SENSOR_ID com um id positivo',
      );
    const sensorId = Number(raw);
    const sensor = await this.prisma.sensor.findUnique({
      where: { id: sensorId },
      include: { dispositivo: true },
    });
    if (!sensor)
      throw new NotFoundException('Sensor configurado não encontrado');
    const dispositivoConfigurado = this.config.get<string>('THINGSPEAK_DEVICE')?.trim();
    if (dispositivoConfigurado && sensor.dispositivo.codigo !== dispositivoConfigurado) throw new BadRequestException('Sensor configurado não pertence ao dispositivo THINGSPEAK_DEVICE');
    if (
      sensor.tipo !== 'temperatura_umidade' ||
      sensor.status !== 'ativo' ||
      sensor.dispositivo.status !== 'ativo'
    )
      throw new BadRequestException(
        'A importação exige sensor temperatura_umidade e dispositivo ativos',
      );
    let dados;
    try {
      dados = await this.buscarDados();
    } catch {
      // Configuration failures are operational errors, not remote feed failures.
      // No raw Axios errors (which include credentials in request params) leave this boundary.
      throw new BadGatewayException('Não foi possível consultar o ThingSpeak');
    }
    const feed = dados?.feeds?.[0];
    if (!feed)
      throw new BadGatewayException('Nenhuma medição encontrada no ThingSpeak');
    const numero = (valor: unknown, min: number, max: number) => {
      if (
        (typeof valor !== 'string' && typeof valor !== 'number') ||
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(valor).trim())
      )
        throw new BadGatewayException('Leitura inválida do ThingSpeak');
      const convertido = Number(valor);
      if (!Number.isFinite(convertido) || convertido < min || convertido > max)
        throw new BadGatewayException('Leitura inválida do ThingSpeak');
      return convertido;
    };
    const temperatura = numero(feed.field1, -50, 65);
    const umidade = numero(feed.field2, 0, 100);
    const opcional = (valor: unknown, max = Infinity) => valor === undefined || valor === null || (typeof valor === 'string' && !valor.trim()) ? null : numero(valor, 0, max);
    const umidadeSolo = opcional(feed.field3, 100);
    const luminosidade = opcional(feed.field4);
    const precipitacao = opcional(feed.field5);
    if (
      typeof feed.created_at !== 'string' ||
      !isISO8601(feed.created_at, { strict: true, strictSeparator: true }) ||
      !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(feed.created_at)
    )
      throw new BadGatewayException('Data inválida do ThingSpeak');
    const dataHora = new Date(feed.created_at);
    if (!Number.isFinite(dataHora.getTime()) || dataHora.getTime() > Date.now())
      throw new BadGatewayException('Data inválida do ThingSpeak');
    const resultado = await this.prisma.$transaction(async (tx) => {
      // Serializa importações do sensor entre processos sem mudar o schema.
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(74006, ${sensorId}::int)`;
      await assertTalhaoRecebeLeituras(tx, sensorId);
      const atual = await tx.sensor.findUnique({
        where: { id: sensorId },
        include: { dispositivo: true },
      });
      if (
        !atual ||
        atual.tipo !== 'temperatura_umidade' ||
        atual.status !== 'ativo' ||
        atual.dispositivo.status !== 'ativo'
        || (dispositivoConfigurado && atual.dispositivo.codigo !== dispositivoConfigurado)
      )
        throw new BadRequestException(
          'Sensor ou dispositivo indisponível para importação',
        );
      const existente = await tx.medicao.findFirst({
        where: { sensor_id: sensorId, data_hora: dataHora },
      });
      if (existente) return { medicao: existente, importada: false };
      const medicao = await tx.medicao.create({
        data: {
          sensor_id: sensorId,
          temperatura,
          umidade,
          umidade_solo: umidadeSolo,
          luminosidade,
          precipitacao,
          pressao: null,
          data_hora: dataHora,
        },
      });
      return { medicao, importada: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    const alertasGerados = resultado.importada
      ? await this.alerts.checkAndCreateAlerts(resultado.medicao.id, sensorId)
      : [];
    return {
      mensagem: resultado.importada
        ? 'Medição salva com sucesso!'
        : 'Medição já importada',
      ...resultado,
      alertasGerados,
    };
  }
}
