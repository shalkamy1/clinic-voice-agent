import { readFileSync } from 'node:fs';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

type Json = Record<string, unknown>;
interface Operation {
  operationId: string;
  requestBody?: { content: { 'application/json': unknown } };
  responses: Record<string, { $ref?: string }>;
  'x-error-codes'?: Record<string, string[]>;
}

const document = parse(readFileSync(new URL('../../../docs/openapi.yaml', import.meta.url), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
};
const ajv = new Ajv2020({ strict: false, allErrors: true });
(addFormats as unknown as (target: Ajv2020) => void)(ajv);
ajv.addSchema(document as unknown as Json, 'api');

const escape = (key: string) => encodeURIComponent(key.replaceAll('~', '~0').replaceAll('/', '~1'));
function check(pointer: string, value: unknown, what: string) {
  const validate = ajv.getSchema(`api#${pointer}`) as ValidateFunction | undefined;
  if (!validate) throw new Error(`No schema at ${pointer}`);
  if (!validate(value)) throw new Error(`${what} breaks the contract: ${ajv.errorsText(validate.errors)}`);
}

export const seen = new Set<string>();

/** Throws when a request or its answer does not follow docs/openapi.yaml. */
export function checkExchange(method: string, path: string, sent: unknown, status: number, received: unknown) {
  const { pathname } = new URL(path, 'http://api');
  const found = Object.keys(document.paths).find((template) =>
    new RegExp(`^${template.replace(/\{\w+\}/g, '[^/]+')}$`).test(pathname),
  );
  const operation = found && document.paths[found]?.[method.toLowerCase()];
  if (!operation) throw new Error(`${method} ${pathname} is not in the contract`);
  const base = `/paths/${escape(found)}/${method.toLowerCase()}`;
  const name = operation.operationId;
  seen.add(name);

  if (status !== 400) {
    if (operation.requestBody) check(`${base}/requestBody/content/application~1json/schema`, sent, `${name} request`);
    else if (sent !== undefined) throw new Error(`${name} takes no body`);
  }
  if (status < 400) {
    const response = operation.responses[status];
    if (!response) throw new Error(`${name} cannot answer ${status}`);
    const at = response.$ref?.slice(1) ?? `${base}/responses/${status}`;
    return check(`${at}/content/application~1json/schema`, received, `${name} answer`);
  }
  check('/components/schemas/Error', received, `${name} error`);
  const { code } = (received as { error: { code: string } }).error;
  const allowed = [...(operation['x-error-codes']?.[status] ?? []), ...(status === 400 ? ['validation_failed'] : [])];
  if (status !== 500 && !allowed.includes(code)) throw new Error(`${name} cannot answer ${status} ${code}`);
}
