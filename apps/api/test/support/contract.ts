import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import addFormats from 'ajv-formats';
import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020';
import { parse } from 'yaml';

/** docs/openapi.yaml, used to check every request and response the tests make. */

interface Operation {
  operationId: string;
  security?: object[];
  requestBody?: object;
  responses: Record<string, { $ref?: string }>;
  'x-error-codes'?: Record<string, string[]>;
}
type Path = Partial<Record<string, Operation>>;

const document = parse(readFileSync(join(__dirname, '../../../../docs/openapi.yaml'), 'utf8')) as {
  paths: Record<string, Path>;
  components: { schemas: { ErrorCode: { enum: string[] } } };
};

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(document, 'contract');

export interface ContractOperation {
  method: string;
  path: string;
  operation: Operation;
}

export const errorCodes = document.components.schemas.ErrorCode.enum;

export const operations: ContractOperation[] = Object.entries(document.paths).flatMap(([path, item]) =>
  ['get', 'post', 'put', 'patch', 'delete'].flatMap((method) => {
    const operation = item[method];
    return operation ? [{ method: method.toUpperCase(), path, operation }] : [];
  }),
);

const patterns = operations.map((entry) => ({
  ...entry,
  pattern: new RegExp(`^${entry.path.replace(/\{\w+\}/g, '[^/]+')}$`),
  // A path without parameters wins over one with them.
  parameters: entry.path.split('{').length,
}));
patterns.sort((a, b) => a.parameters - b.parameters);

const compiled = new Map<string, ValidateFunction>();
function validator(...pointer: string[]): ValidateFunction {
  const ref = `contract#/${pointer.map((part) => part.replaceAll('~', '~0').replaceAll('/', '~1')).join('/')}`;
  let validate = compiled.get(ref);
  if (!validate) {
    validate = ajv.compile({ $ref: ref });
    compiled.set(ref, validate);
  }
  return validate;
}

/** Throws when an exchange does not match the contract. */
export function checkExchange(method: string, url: string, request: unknown, status: number, body: unknown): void {
  const path = url.split('?')[0]!;
  const entry = patterns.find((candidate) => candidate.method === method && candidate.pattern.test(path));
  if (!entry) throw new Error(`${method} ${path} is not in the contract`);
  const { operation } = entry;
  const at = ['paths', entry.path, method.toLowerCase()];
  const label = `${method} ${path} -> ${status}`;

  const response = operation.responses[String(status)] ?? operation.responses.default!;
  const pointer = response.$ref
    ? ['components', 'responses', response.$ref.split('/').at(-1)!]
    : [...at, 'responses', String(status)];
  const validate = validator(...pointer, 'content', 'application/json', 'schema');
  if (!validate(body)) {
    throw new Error(`${label}: the response breaks the contract\n${JSON.stringify(validate.errors, null, 1)}`);
  }

  if (status >= 400) {
    const { code } = (body as { error: { code: string } }).error;
    const listed = operation['x-error-codes']?.[String(status)] ?? [];
    const common = status === 500 ? ['internal_error'] : status === 400 ? ['validation_failed'] : [];
    if (![...listed, ...common].includes(code)) throw new Error(`${label}: ${code} is not listed for it`);
  } else if (operation.requestBody) {
    const accepts = validator(...at, 'requestBody', 'content', 'application/json', 'schema');
    if (!accepts(request)) {
      throw new Error(`${label}: accepted a body the contract refuses\n${JSON.stringify(accepts.errors, null, 1)}`);
    }
  }
}
