// Synthetic inputs only. Never import/read the six official data-platform files.
// Standard crop labels/IDs below are required by the real preliminary inventory
// checks. All companies, farms, agronomy, dates, areas and hardware are invented.
import type { PrismaClient } from '../../../src/generated/prisma/client.js';
import type {
  Manifest,
  Sources,
} from '../../../src/tools/data-platform/importer.js';
import type {
  PreliminaryConfig,
  PreliminarySources,
} from '../../../src/tools/data-platform/preliminary.js';

export const companyIds = [990001, 990002];
export const companyName = 'CI catalog synthetic company A';
export const legacyPropertyId = 990101;
export const legacyPlotId = 990201;
export const legacyCultures = [
  { id: 1, nome: 'Uva Vitória', variedade: 'Sem semente' },
  { id: 2, nome: 'Manga', variedade: 'Tommy Atkins' },
  { id: 3, nome: 'Uva fresca', variedade: null },
  { id: 4, nome: 'Goiaba', variedade: 'Paluma' },
  { id: 5, nome: 'Melão', variedade: 'Amarelo' },
].map((row) => ({
  ...row,
  temperatura_min: 10,
  temperatura_max: 20,
  umidade_min: 30,
  umidade_max: 40,
  ciclo_medio_dias: 90,
  descricao: 'CI preserved synthetic legacy',
}));

export function syntheticCatalog() {
  const fazendas: Sources['fazendas'] = [1, 2, 3].map((id) => ({
    id,
    nome: `CI import synthetic farm ${id}`,
    municipio: 'CI synthetic municipality',
    uf: 'PE',
    area_total_ha: 100 + id,
    produtor: 'CI synthetic producer',
    status: 'Ativa',
    latitude: id / 10,
    longitude: -id / 10,
  }));
  const culturas: PreliminarySources['culturas'] = [
    ...legacyCultures
      .filter((row) => [2, 4, 5].includes(row.id))
      .map(({ nome, variedade }) => ({ nome, variedade: variedade! })),
    ...Array.from({ length: 9 }, (_, i) => ({
      nome: `CI import culture ${i + 1}`,
      variedade: `CI variety ${i + 1}`,
    })),
  ].map((row) => ({
    ...row,
    temperatura_min: 11,
    temperatura_max: 21,
    umidade_min: 35,
    umidade_max: 45,
    ciclo_medio_dias: 95,
    descricao: 'CI synthetic source reference',
  }));
  const talhoes: Sources['talhoes'] = Array.from({ length: 18 }, (_, i) => ({
    codigo: `CI-IMPORT-PLOT-${String(i + 1).padStart(2, '0')}`,
    fazenda_id: Math.floor(i / 6) + 1,
    nome: `CI synthetic plot ${i + 1}`,
    cultura: culturas[i % 12].nome,
    variedade: culturas[i % 12].variedade,
    data_plantio_atual: '2040-01-10',
    previsao_colheita_atual: '2040-05-10',
    estagio: 'CI synthetic stage',
    poligono: {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [0.01, 0],
          [0.01, 0.01],
          [0, 0],
        ],
      ],
    },
    ph_referencia: 6,
  }));
  const sensores: Sources['sensores'] = talhoes.flatMap((plot, i) =>
    [0, 1].map((kind) => ({
      codigo: `CI-IMPORT-SENSOR-${String(i * 2 + kind + 1).padStart(2, '0')}`,
      talhao_codigo: plot.codigo,
      fazenda_id: plot.fazenda_id,
      tipo: kind === 0 ? 'estacao_climatica' : 'sonda_solo',
      latitude: 0,
      longitude: 0,
      offline_atual: false,
      bateria: 0,
      sinal_dbm: -50,
      firmware: 'ci-fixture',
    })),
  );
  const sources: Sources = { fazendas, talhoes, sensores };
  const preliminary: PreliminarySources = {
    fazendas,
    culturas,
    procedencia: {
      commit: 'SYNTHETIC-TEST-INPUT-NOT-AN-OFFICIAL-COMMIT',
      hashes: {},
    },
  };
  const config: PreliminaryConfig = {
    version: 1,
    demonstrativo: true,
    autorizarEscrita: true,
    aceitarVariedadesSomenteNosTalhoes: true,
    fazendas: fazendas.map((farm) => ({
      fazendaId: farm.id,
      empresaId: companyIds[0],
      razaoSocialEsperada: companyName,
      unidadeArea: 'ha',
    })),
  };
  return { sources, preliminary, config };
}

type Prepared = {
  fazendas: {
    fazendaId: number;
    propriedadeId: number | null;
    empresaId: number;
  }[];
  culturas: { nome: string; variedade: string; culturaId: number | null }[];
};
export function manifestFrom(prepared: Prepared, sources: Sources): Manifest {
  return {
    version: 1,
    demonstrativo: true,
    sensorIdentity: 'codigo-oficial-em-Dispositivo.codigo',
    fazendas: prepared.fazendas.map((farm) => {
      if (farm.propriedadeId === null)
        throw new Error(
          'Cannot import from a dry-run with unresolved property IDs',
        );
      return {
        fazendaId: farm.fazendaId,
        propriedadeId: farm.propriedadeId,
        empresaId: farm.empresaId,
        unidadeArea: 'ha',
      };
    }),
    culturas: prepared.culturas.map((culture) => {
      if (culture.culturaId === null)
        throw new Error(
          'Cannot import from a dry-run with unresolved culture IDs',
        );
      return {
        nome: culture.nome,
        variedade: culture.variedade,
        culturaId: culture.culturaId,
      };
    }),
    talhoes: sources.talhoes.map((plot) => ({
      codigo: plot.codigo,
      areaHa: 1,
    })),
    sensores: sources.sensores.map((sensor) => ({
      codigo: sensor.codigo,
      modelo: 'CI synthetic hardware',
      tipoSensor: sensor.tipo,
      unidadeMedida: 'CI synthetic unit',
      statusDispositivo: 'ativo',
      statusSensor: 'ativo',
    })),
  };
}

export async function seedSyntheticCatalog(db: PrismaClient) {
  await db.$transaction(async (tx) => {
    await tx.empresa.createMany({
      data: [
        {
          id: companyIds[0],
          razao_social: companyName,
          cpf_cnpj: 'CI-NOT-A-REAL-DOCUMENT-A',
          tipo: 'CI synthetic',
          status: 'ativo',
        },
        {
          id: companyIds[1],
          razao_social: 'CI catalog synthetic company B',
          cpf_cnpj: 'CI-NOT-A-REAL-DOCUMENT-B',
          tipo: 'CI synthetic',
          status: 'ativo',
        },
      ],
    });
    await tx.cultura.createMany({ data: legacyCultures });
    await tx.propriedade.create({
      data: {
        id: legacyPropertyId,
        empresa_id: companyIds[0],
        nome: 'CI preserved legacy property',
        municipio: 'CI synthetic municipality',
        estado: 'PE',
        area_total: 10,
        status: 'ativo',
        latitude: null,
        longitude: null,
      },
    });
    await tx.talhao.create({
      data: {
        id: legacyPlotId,
        propriedade_id: legacyPropertyId,
        codigo: 'CI-IMPORT-LEGACY',
        nome: 'CI preserved legacy plot',
        area: 1,
        status: 'ativo',
        culturas: {
          create: {
            cultura_id: 2,
            data_plantio: new Date('2039-01-01T00:00:00Z'),
            status: 'ativo',
          },
        },
      },
    });
  });
}
