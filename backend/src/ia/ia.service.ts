import { BadGatewayException, GatewayTimeoutException, HttpException, Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QualidadeUvaDto } from './dto/qualidade-uva.dto.js';

export interface GrapeQualityResult {
  quality_score: number;
  quality_category: 'Low' | 'Medium' | 'High' | 'Premium';
}

@Injectable()
export class IaService {
  constructor(private readonly config: ConfigService) {}

  async qualidadeUva(dto: QualidadeUvaDto): Promise<GrapeQualityResult> {
    const raw = this.config.get<string>('GRAPE_QUALITY_API_URL');
    let url: URL;
    try {
      if (!raw?.trim()) throw new Error();
      url = new URL(raw.trim());
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
      url.pathname = `${url.pathname.replace(/\/+$/, '')}/predict/grape-quality`;
    } catch {
      throw new ServiceUnavailableException('Serviço de qualidade da uva não configurado corretamente');
    }
    const apiKey = this.config.get<string>('GRAPE_QUALITY_API_KEY');
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new ServiceUnavailableException('Serviço de qualidade da uva não configurado corretamente');
    const timeout = Number(this.config.get<string | number>('GRAPE_QUALITY_API_TIMEOUT_MS', 10000));
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 120000) throw new ServiceUnavailableException('Timeout do serviço de qualidade da uva inválido');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      // Only model features and this service's key cross the boundary. Never forward frontend credentials.
      const response = await fetch(url.toString(), {
        method: 'POST', redirect: 'manual', signal: controller.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json', 'x-ml-api-key': apiKey },
        body: JSON.stringify({ variety: dto.variety, acidity_ph: dto.acidity_ph, sugar_content_brix: dto.sugar_content_brix,
          berry_size_mm: dto.berry_size_mm, cluster_weight_g: dto.cluster_weight_g, sun_exposure_hours: dto.sun_exposure_hours,
          soil_moisture_percent: dto.soil_moisture_percent, rainfall_mm: dto.rainfall_mm }),
      });
      if (response.status === 400 || response.status === 422) throw new UnprocessableEntityException('Dados rejeitados pelo serviço de qualidade da uva');
      if (response.status >= 500 || [401, 403, 429].includes(response.status)) throw new ServiceUnavailableException('Serviço de qualidade da uva indisponível no momento');
      if (response.status !== 200) throw new BadGatewayException('Resposta inválida do serviço de qualidade da uva');
      let data: unknown;
      try { data = await response.json(); }
      catch { throw new BadGatewayException('Resposta inválida do serviço de qualidade da uva'); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new BadGatewayException('Resposta inválida do serviço de qualidade da uva');
      const result = data as Record<string, unknown>;
      if (typeof result.quality_score !== 'number' || !Number.isFinite(result.quality_score) || typeof result.quality_category !== 'string' || !['Low', 'Medium', 'High', 'Premium'].includes(result.quality_category)) throw new BadGatewayException('Resposta inválida do serviço de qualidade da uva');
      // Classification is computed by Python BEFORE rounding: do not recompute it from the returned score.
      return { quality_score: result.quality_score, quality_category: result.quality_category as GrapeQualityResult['quality_category'] };
    } catch (error) {
      if (controller.signal.aborted) throw new GatewayTimeoutException('Tempo limite do serviço de qualidade da uva excedido');
      if (error instanceof HttpException) throw error;
      // Do not expose/log upstream URLs, request inputs, raw errors or Python tracebacks.
      throw new ServiceUnavailableException('Serviço de qualidade da uva indisponível no momento');
    } finally {
      clearTimeout(timer);
    }
  }
}
