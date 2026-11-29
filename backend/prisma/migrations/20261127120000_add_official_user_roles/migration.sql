-- Additive only: existing ADMIN/COMUM users are preserved without reclassification.
ALTER TYPE "TipoUsuario" ADD VALUE IF NOT EXISTS 'PROPRIETARIO';
ALTER TYPE "TipoUsuario" ADD VALUE IF NOT EXISTS 'PRODUTOR';
ALTER TYPE "TipoUsuario" ADD VALUE IF NOT EXISTS 'AGRONOMO';
