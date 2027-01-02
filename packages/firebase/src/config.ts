import type { ApiEventName, SettingsContent, CustomerSet } from '@cloudcommerce/types';
import { join as joinPath } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as dotenv from 'dotenv';
import _config, { BaseConfig } from '@cloudcommerce/config';
import * as _logger from 'firebase-functions/logger';
import { redactCardData } from './helpers/redact-card-data';

export { redactCardData };

if (
  !process.env.DEPLOY_REGION
  && !process.env.DEPLOY_REGION
  && !process.env.ECOM_STORE_ID
) {
  const pwd = process.cwd();
  dotenv.config();
  dotenv.config({ path: joinPath(pwd, 'functions/.env') });
}

const {
  SETTINGS_FILEPATH,
  DEPLOY_REGION,
  DEPLOY_MEMORY,
  SSR_DEPLOY_REGION,
  SSR_DEPLOY_MEMORY,
  SSR_DEPLOY_TIMEOUT_SECONDS,
  SSR_DEPLOY_MIN_INSTANCES,
  MODULES_DEPLOY_MEMORY,
  API_EVENTS_DELAYED_MS,
} = process.env;

let settingsContentFile = SETTINGS_FILEPATH && existsSync(SETTINGS_FILEPATH)
  ? SETTINGS_FILEPATH
  : joinPath(process.cwd(), 'content/settings.json');
if (!existsSync(settingsContentFile)) {
  settingsContentFile = joinPath(process.cwd(), 'functions/ssr/content/settings.json');
}
const settingsContent: SettingsContent = JSON.parse(readFileSync(settingsContentFile, 'utf-8'));

export const configApps = {
  emails: {
    appId: 1243,
    events: [
      'orders-anyStatusSet',
    ] as ApiEventName[],
  },
  discounts: {
    appId: 1252,
  },
  customShipping: {
    appId: 1253,
  },
  correios: {
    appId: 126334,
  },
  frenet: {
    appId: 1244,
    events: [
      'orders-new',
    ] as ApiEventName[],
  },
  flashCourier: {
    appId: 104136,
  },
  mandae: {
    appId: 124677,
  },
  jadlog: {
    appId: 115229,
  },
  datafrete: {
    appId: 123886,
  },
  melhorEnvio: {
    appId: 1236,
    events: [
      'orders-anyStatusSet',
    ] as ApiEventName[],
  },
  customPayment: {
    appId: 108091,
  },
  loyaltyPoints: {
    appId: 124890,
    events: [
      'orders-new',
      'orders-anyStatusSet',
    ] as ApiEventName[],
  },
  mercadoPago: {
    appId: 111223,
  },
  pagarMe: {
    appId: 117391,
  },
  pagarMeV5: {
    appId: 112381,
    events: [
      'orders-cancelled',
      'products-priceSet',
      'products-quantitySet',
    ] as ApiEventName[],
  },
  appmax: {
    appId: 100478,
  },
  paypal: {
    appId: 1250,
  },
  asaas: {
    appId: 148182,
  },
  vindi: {
    appId: 120952,
  },
  yapay: {
    appId: 120950,
  },
  woovi: {
    appId: 120963,
  },
  braspag: {
    appId: 112906,
  },
  pix: {
    appId: 101827,
  },
  galaxPay: {
    appId: 123188,
    events: [
      'orders-cancelled',
    ] as ApiEventName[],
  },
  pagaleve: {
    appId: 113537,
  },
  pagHiper: {
    appId: 1251,
  },
  tinyErp: {
    appId: 105922,
    events: [
      'orders-anyStatusSet',
      'products-new',
      'products-priceSet',
      'applications-dataSet',
    ] as ApiEventName[],
  },
  blingErp: {
    appId: 102418,
    events: [
      'orders-anyStatusSet',
      'products-new',
      'products-priceSet',
      'products-quantitySet',
      'applications-dataSet',
    ] as ApiEventName[],
  },
  evendas: {
    appId: 109851,
    events: [
      'carts-customerSet',
      'orders-anyStatusSet',
    ] as ApiEventName[],
  },
  affiliateProgram: {
    appId: 119753,
    events: [
      'orders-anyStatusSet',
      'customers-new',
    ] as ApiEventName[],
  },
  webhooksApp: {
    appId: 123113,
    events: [
      'applications-dataSet',
      'orders-anyStatusSet',
      'carts-delayed',
    ] as ApiEventName[],
  },
};

const disabledEvents: ApiEventName[] = [];
const mergeConfig = {
  hello: 'from @cloudcommerce/firebase',
  httpsFunctionOptions: {
    region: DEPLOY_REGION || 'us-east4',
    memory: (DEPLOY_MEMORY as '128MB' | '256MB' | '512MB' | '1GB' | '2GB') || '256MB',
    maxInstances: 100,
  },
  ssrFunctionOptions: {
    region: SSR_DEPLOY_REGION || DEPLOY_REGION || 'us-east4',
    memory: (SSR_DEPLOY_MEMORY as '256MiB' | '512MiB' | '1GiB' | '2GiB' | '4GiB') || '1GiB',
    timeoutSeconds: SSR_DEPLOY_TIMEOUT_SECONDS ? Number(SSR_DEPLOY_TIMEOUT_SECONDS) : 10,
    minInstances: SSR_DEPLOY_MIN_INSTANCES ? Number(SSR_DEPLOY_MIN_INSTANCES) : 0,
  },
  modulesFunctionOptions: {
    memory: (MODULES_DEPLOY_MEMORY as '256MiB' | '512MiB' | '1GiB' | '2GiB') || '512MiB',
    timeoutSeconds: 120,
  },
  apiEvents: {
    delayedMs: API_EVENTS_DELAYED_MS
      ? parseInt(API_EVENTS_DELAYED_MS, 10)
      : 1000 * 60 * 5,
    disabledEvents,
  },
  apps: configApps,
  settingsContent,
  metafields: {},
};
_config.set(mergeConfig);

export type AntiFraudConfig = false | {
  checkoutWindowMs?: number;
  checkoutLimitAddr?: number;
  checkoutLimitIp?: number;
  ttlHours?: number;
};

export const checkoutRateLimitsCollection = 'checkoutRateLimits';

/* Opt-in gates for stores that only sell to registered/approved customers (B2B, wholesale).
Use `customersOnly` together with `passport.newCustomer: { enabled: false }`, otherwise
customers auto-created on first login get `enabled: true` (Store API default) and pass the gate. */
export type CheckoutGatesConfig = {
  /* Reject checkout when the customer doesn't exist yet or `enabled !== true` */
  customersOnly?: boolean;
  /* Reject checkout when `customer.staff_signature !== true` (staff approval mark) */
  requireStaffSignature?: boolean;
  /* Reject checkout when items subtotal is lower than this value */
  minSubtotal?: number;
};

export type PassportConfig = {
  /* Fields merged into customers auto-created on first (social/email link) login */
  newCustomer?: Partial<CustomerSet>;
};

export const config = _config as {
  get(): BaseConfig & typeof mergeConfig & {
    metafields: Record<string, any>;
    checkoutAntiFraud?: AntiFraudConfig;
    checkout?: CheckoutGatesConfig;
    passport?: PassportConfig;
  };
  // eslint-disable-next-line
  set(config: any): void;
};

export default config;

export const asyncLocalStorage = new AsyncLocalStorage<{ execId: string }>();

const secretHeaderRegex = /^(authorization|access-token|x-access-token|x-api-key|api-key|token|cookie|merchant-?key)$/i;

const maskHeaders = (headers: any) => {
  if (!headers || typeof headers !== 'object') return headers;
  const masked = { ...(typeof headers.toJSON === 'function' ? headers.toJSON() : headers) };
  Object.keys(masked).forEach((name) => {
    if (secretHeaderRegex.test(name)) masked[name] = '***';
  });
  return masked;
};

// Keep credentials sent on request headers (e.g. Axios error config) out of logs
const maskSecrets = (value: any, depth = 0): any => {
  if (!value || typeof value !== 'object' || depth > 3) return value;
  if (value.isAxiosError) {
    const err = Object.create(
      Object.getPrototypeOf(value),
      Object.getOwnPropertyDescriptors(value),
    );
    // Raw HTTP request has the headers on a plain string
    delete err.request;
    if (err.config) err.config = { ...err.config, headers: maskHeaders(err.config.headers) };
    if (err.response) {
      const {
        status, statusText, headers, data,
      } = err.response;
      err.response = {
        status, statusText, headers, data,
      };
    }
    return err;
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskSecrets(item, depth + 1));
  }
  const proto = Object.getPrototypeOf(value);
  // Plain objects only, Axios config may have no prototype
  if (proto !== Object.prototype && proto !== null) return value;
  const masked: Record<string, any> = {};
  Object.keys(value).forEach((key) => {
    masked[key] = key === 'headers'
      ? maskHeaders(value[key])
      : maskSecrets(value[key], depth + 1);
  });
  return masked;
};

const log = (level: 'info' | 'warn' | 'error', _msg: any, _d?: Record<string, any>) => {
  let msg = _msg;
  let d = _d;
  try {
    // Card secrets are removed at any depth, including Axios request bodies
    msg = maskSecrets(redactCardData(_msg));
    d = maskSecrets(redactCardData(_d));
  } catch {
    // Unexpected object (e.g. throwing getter), log as received
  }
  const execId = asyncLocalStorage.getStore()?.execId;
  if (execId) {
    if (d) {
      if (typeof d === 'object') {
        d = { ...d, execId };
      }
    } else {
      d = { execId };
    }
  }
  return d ? _logger[level](msg, d) : _logger[level](msg);
};

export const logger = {
  info(msg: any, d?: Record<string, any>) {
    return log('info', msg, d);
  },
  warn(msg: any, d?: Record<string, any>) {
    return log('warn', msg, d);
  },
  error(msg: any, d?: Record<string, any>) {
    return log('error', msg, d);
  },
};

// @ts-expect-error: Fallback only, `logger.log` not intended to be typed.
logger.log = logger.info;

export const createExecContext = (next: (...args: any[]) => any) => {
  try {
    return asyncLocalStorage.run({ execId: `${Date.now() + Math.random()}` }, next);
  } catch (err) {
    logger.error(err, {
      __onExecContextRunExp: 1,
    });
    throw err;
  }
};
