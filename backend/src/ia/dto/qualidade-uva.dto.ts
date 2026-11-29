import { IsNumber, IsOptional, IsPositive, IsString, Max, Min } from 'class-validator';

// Mirrors GrapeQualityInput in ml-service/main.py. No variety whitelist or inferred sensor values.
export class QualidadeUvaDto {
  @IsString()
  variety!: string;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(14)
  acidity_ph!: number;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(100)
  sugar_content_brix!: number;

  @IsNumber({ allowInfinity: false, allowNaN: false })
  @IsPositive()
  berry_size_mm!: number;

  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @IsPositive()
  cluster_weight_g?: number | null;

  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(24)
  sun_exposure_hours?: number | null;

  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(100)
  soil_moisture_percent?: number | null;

  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  rainfall_mm?: number | null;
}
