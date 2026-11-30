import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';

export class PreliminaryConflict extends Error {}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new PreliminaryConflict(message);
}
const positiveId = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) > 0 && Number(value) <= 2147483647;
const normalized = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const key = (name: string, variety: string | null) =>
  JSON.stringify([name, variety]);
const fields = [
  'temperatura_min',
  'temperatura_max',
  'umidade_min',
  'umidade_max',
  'ciclo_medio_dias',
] as const;
type Agronomy = Record<(typeof fields)[number], number>;
type CultureSource = Agronomy & {
  nome: string;
  variedades: string;
  descricao: string;
};
type CultureData = Agronomy & {
  nome: string;
  variedade: string;
  descricao: string;
};
type Farm = {
  id: number;
  nome: string;
  municipio: string;
  uf: string;
  area_total_ha: number;
  latitude: number;
  longitude: number;
  status: string;
};
type PropertyData = {
  empresa_id: number;
  nome: string;
  municipio: string;
  estado: string;
  area_total: number;
  latitude: number;
  longitude: number;
  status: string;
};
export interface PreliminarySources {
  fazendas: Farm[];
  culturas: CultureData[];
  procedencia: { commit: string; hashes: Record<string, string> };
}
export interface PreliminaryConfig {
  version: 1;
  demonstrativo: true;
  autorizarEscrita: boolean;
  aceitarVariedadesSomenteNosTalhoes: boolean;
  fazendas: {
    fazendaId: number;
    empresaId: number;
    razaoSocialEsperada: string;
    unidadeArea: 'ha';
  }[];
}
const commit = 'bcea25cb6bdbc32b51fc892f991ad6d883012aa9';
const hashes: Record<string, string> = {
  'fazendas.json':
    '3e046733db6b2f7d75eb6527abeb2ceeb75de40f7c4eff92342f26df4b619289',
  'talhoes.json':
    'e539acbba2796d884aa8b80b7bc6fcd4c0edaf66d7bdf9d4d60ac8db37f03e07',
  'culturas.json':
    '10feeefd46986d8b10c169c4ee9068cbbec416b0065a96fe4c39f6b5ab04017f',
  'sensores.json':
    '156f46ebef1ee35ef0fe0ab38bcdab176e7d2452b2da187fc6f0a23c908e6574',
  'DICIONARIO_DE_DADOS.md':
    'b41a86bca589be29dbe6c4d9a9f16add27442fc5b41529d0542830a89953b735',
};
export async function loadPreliminarySources(
  directory: string,
): Promise<PreliminarySources> {
  const references = JSON.parse(
    await readFile(join(directory, 'REFERENCIAS.json'), 'utf8'),
  );
  check(
    references.commit === commit &&
      references.repository ===
        'https://github.com/Projeto-Vale-de-Sao-Francisco/data-platform',
    'Procedência não reconhecida',
  );
  const contents: Record<string, string> = {};
  for (const [file, expected] of Object.entries(hashes)) {
    const bytes = await readFile(join(directory, file));
    const entries = references.files.filter(
      (entry: { local_path: string }) =>
        entry.local_path === `backend/import-data/data-platform/${file}`,
    );
    check(
      entries.length === 1 &&
        entries[0].sha256 === expected &&
        createHash('sha256').update(bytes).digest('hex') === expected,
      `Hash/procedência divergente: ${file}`,
    );
    contents[file] = bytes.toString('utf8');
  }
  const lines = <T>(file: string): T[] =>
    contents[file]
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as T);
  const fazendas = lines<Farm>('fazendas.json');
  const base = lines<CultureSource>('culturas.json');
  const plots = lines<{
    fazenda_id: number;
    cultura: string;
    variedade: string;
  }>('talhoes.json');
  check(
    fazendas.length === 3 && base.length === 4 && plots.length === 18,
    'Quantidades de origem inesperadas',
  );
  check(
    plots.every((plot) => fazendas.some((farm) => farm.id === plot.fazenda_id)),
    'Referência de fazenda inválida',
  );
  const pairs = [
    ...new Map(
      plots.map((plot) => [key(plot.cultura, plot.variedade), plot]),
    ).values(),
  ];
  check(pairs.length === 12, 'Esperados 12 pares de cultura/variedade');
  const culturas = pairs
    .map((pair): CultureData => {
      const candidates = base.filter(
        (culture) => culture.nome === pair.cultura,
      );
      check(candidates.length === 1, 'Cultura de origem ausente ou ambígua');
      const source = candidates[0];
      check(
        fields.every((field) => Number.isFinite(source[field])) &&
          source.temperatura_min <= source.temperatura_max &&
          source.umidade_min <= source.umidade_max &&
          source.ciclo_medio_dias > 0,
        'Parâmetros de origem inválidos',
      );
      return {
        nome: pair.cultura,
        variedade: pair.variedade,
        descricao: source.descricao,
        ...Object.fromEntries(fields.map((field) => [field, source[field]])),
      } as CultureData;
    })
    .sort((a, b) =>
      key(a.nome, a.variedade).localeCompare(key(b.nome, b.variedade)),
    );
  return { fazendas, culturas, procedencia: { commit, hashes: { ...hashes } } };
}

const inventory = [
  { id: 1, nome: 'Uva Vitória', variedade: 'Sem semente' },
  { id: 2, nome: 'Manga', variedade: 'Tommy Atkins' },
  { id: 3, nome: 'Uva fresca', variedade: null },
  { id: 4, nome: 'Goiaba', variedade: 'Paluma' },
  { id: 5, nome: 'Melão', variedade: 'Amarelo' },
];
const reusedIds = new Set([2, 4, 5]);
export const APPLY_CONFIRMATION = 'AUTORIZO_CADASTROS_PRELIMINARES';
export function validateExecution(
  config: PreliminaryConfig,
  apply: boolean,
  confirmation?: string,
) {
  check(
    config?.version === 1 &&
      config.demonstrativo === true &&
      Array.isArray(config.fazendas),
    'Configuração demonstrativa inválida',
  );
  check(
    config.aceitarVariedadesSomenteNosTalhoes === true,
    'Confirme limites por cultura para Keitt e Arra 15',
  );
  check(
    config.fazendas.length === 3 &&
      new Set(config.fazendas.map((farm) => farm.fazendaId)).size === 3,
    'Mapeamento das três fazendas obrigatório',
  );
  check(
    config.fazendas.every(
      (farm) =>
        [1, 2, 3].includes(farm.fazendaId) &&
        positiveId(farm.empresaId) &&
        typeof farm.razaoSocialEsperada === 'string' &&
        farm.razaoSocialEsperada.trim().length > 0 &&
        farm.unidadeArea === 'ha',
    ),
    'Empresa, razão social e unidade ha exigem revisão explícita',
  );
  if (apply)
    check(
      config.autorizarEscrita === true && confirmation === APPLY_CONFIRMATION,
      'Apply exige autorização na configuração e confirmação explícita no ambiente',
    );
}

export async function preparePreliminary(
  prisma: Pick<PrismaClient, '$transaction'>,
  sources: PreliminarySources,
  config: PreliminaryConfig,
  options: { apply?: boolean; confirmation?: string } = {},
) {
  const apply = options.apply === true;
  validateExecution(config, apply, options.confirmation);
  return prisma.$transaction(
    async (tx) => {
      if (apply) {
        // No unique keys exist for these identities. This also blocks non-cooperating writers.
        await tx.$executeRaw`LOCK TABLE "Cultura", "Propriedade" IN SHARE ROW EXCLUSIVE MODE`;
        await tx.$queryRaw`SELECT id FROM "Empresa" WHERE id IN (${Prisma.join(config.fazendas.map((farm) => farm.empresaId))}) FOR SHARE`;
      } else {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      }
      const empresas = await tx.empresa.findMany({
        where: { id: { in: config.fazendas.map((farm) => farm.empresaId) } },
        select: { id: true, razao_social: true, status: true },
      });
      const properties = await tx.propriedade.findMany();
      const cultures = await tx.cultura.findMany();
      for (const expected of inventory) {
        const row = cultures.find((culture) => culture.id === expected.id);
        check(
          row &&
            row.nome === expected.nome &&
            row.variedade === expected.variedade,
          `Inventário legado divergente: Cultura ID ${expected.id}`,
        );
      }
      const propertyPlan = sources.fazendas.map((farm) => {
        const mapping = config.fazendas.find(
          (entry) => entry.fazendaId === farm.id,
        );
        check(mapping, 'Fazenda sem mapeamento');
        const company = empresas.find(
          (entry) => entry.id === mapping.empresaId,
        );
        check(
          company &&
            company.razao_social === mapping.razaoSocialEsperada &&
            company.status === 'ativo',
          `Empresa ausente, inativa ou divergente: fazenda ${farm.id}`,
        );
        const data: PropertyData = {
          empresa_id: mapping.empresaId,
          nome: farm.nome,
          municipio: farm.municipio,
          estado: farm.uf,
          area_total: farm.area_total_ha,
          latitude: farm.latitude,
          longitude: farm.longitude,
          status: 'ativo',
        };
        const candidates = properties.filter(
          (property) => normalized(property.nome) === normalized(farm.nome),
        );
        check(candidates.length <= 1, `Propriedade ambígua: ${farm.nome}`);
        const existing = candidates[0];
        check(
          !existing ||
            Object.entries(data).every(
              ([field, value]) =>
                existing[field as keyof typeof existing] === value,
            ),
          `Propriedade conflitante: ${farm.nome}`,
        );
        return {
          fazendaId: farm.id,
          data,
          id: existing?.id ?? null,
          acao: existing ? 'reutilizar' : 'criar',
        };
      });
      const divergencias: {
        culturaId: number;
        nome: string;
        variedade: string;
        campo: string;
        existente: number | null;
        origem: number;
        decisao: string;
      }[] = [];
      const culturePlan = sources.culturas.map((data) => {
        const candidates = cultures.filter(
          (culture) =>
            normalized(culture.nome) === normalized(data.nome) &&
            normalized(culture.variedade ?? '') === normalized(data.variedade),
        );
        check(
          candidates.length <= 1,
          `Cultura ambígua: ${data.nome}/${data.variedade}`,
        );
        const existing = candidates[0];
        check(
          !existing ||
            (existing.nome === data.nome &&
              existing.variedade === data.variedade),
          `Correspondência não exata: ${data.nome}/${data.variedade}`,
        );
        if (existing) {
          for (const field of fields) {
            if (existing[field] !== data[field]) {
              check(
                reusedIds.has(existing.id),
                `Cultura existente divergente: ${data.nome}/${data.variedade}/${field}`,
              );
              divergencias.push({
                culturaId: existing.id,
                nome: data.nome,
                variedade: data.variedade,
                campo: field,
                existente: existing[field],
                origem: data[field],
                decisao: 'preservar legado; sem atualização',
              });
            }
          }
          check(
            reusedIds.has(existing.id) || existing.descricao === data.descricao,
            `Descrição divergente: ${data.nome}/${data.variedade}`,
          );
        }
        return {
          data,
          id: existing?.id ?? null,
          acao: existing ? 'reutilizar' : 'criar',
        };
      });
      // Plan every record before the first INSERT; no updates/upserts/deletes.
      if (apply) {
        for (const entry of propertyPlan)
          if (entry.id === null)
            entry.id = (await tx.propriedade.create({ data: entry.data })).id;
        for (const entry of culturePlan)
          if (entry.id === null)
            entry.id = (await tx.cultura.create({ data: entry.data })).id;
      }
      return {
        modo: apply ? 'apply' : 'dry-run',
        procedencia: sources.procedencia,
        quantidades: {
          propriedadesACriar: propertyPlan.filter(
            (entry) => entry.acao === 'criar',
          ).length,
          culturasACriar: culturePlan.filter((entry) => entry.acao === 'criar')
            .length,
        },
        fazendas: propertyPlan.map((entry) => ({
          fazendaId: entry.fazendaId,
          propriedadeId: entry.id,
          empresaId: entry.data.empresa_id,
          unidadeArea: 'ha',
          acao: entry.acao,
        })),
        culturas: culturePlan.map((entry) => ({
          nome: entry.data.nome,
          variedade: entry.data.variedade,
          culturaId: entry.id,
          acao: entry.acao,
          parametrosDeOrigem: entry.data,
        })),
        divergencias,
        legadosIntactos: [1, 3],
        observacoes: [
          'Keitt e Arra 15 usam os limites de sua cultura; variedades constam somente nos talhões.',
          'Parâmetros preditivos e datas de colheita não são alterados.',
        ],
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout: 60_000,
      maxWait: 10_000,
    },
  );
}
