/*
Card data must never be logged: the CVV is sensitive authentication data that
PCI DSS forbids storing after authorization (encrypted or not), and card hashes
and tokens are generated with it and may be charged. Only the brand and last
digits are kept, enough to identify the card on support.
*/

// Secret wherever it is, e.g. Pagar.me v4 `card_hash` or Vindi `gateway_token`
const secretKeyRegex = /^(cvv2?|cvc2?|card_?cvv|security_?code|card_?(hash|token|number)|gateway_?token)$/i;
// Card objects, e.g. `transaction.credit_card`, Appmax `CreditCard`, Pagar.me `card`
const cardKeyRegex = /^(credit_?card|card)$/i;
const cardSafeKeys = ['company', 'brand', 'last_digits', 'last_four_digits', 'save', 'installments'];

export type RedactOptions = {
  // Keep only the last 2 digits of `doc_number` (CPF/CNPJ)
  maskDocNumber?: boolean,
};

const isPlainObject = (value: object) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const maskDocNumber = (doc: any) => {
  if (typeof doc !== 'string' && typeof doc !== 'number') return doc;
  return String(doc).replace(/\d(?=(?:\D*\d){2})/g, '*');
};

const redact = (
  value: any,
  opts: RedactOptions,
  isCard: boolean,
  ancestors: Set<object>,
): any => {
  if (typeof value === 'string') {
    // e.g. request body of an Axios error or `err.payment = JSON.stringify(...)`
    const str = value.trimStart();
    if ((str[0] === '{' || str[0] === '[') && str.length <= 1000000) {
      let parsed: any;
      try {
        parsed = JSON.parse(str);
      } catch {
        parsed = undefined;
      }
      if (parsed !== undefined) {
        const redactedJson = JSON.stringify(redact(parsed, opts, isCard, ancestors));
        return redactedJson === JSON.stringify(parsed) ? value : redactedJson;
      }
    }
  }
  if (value === null || typeof value !== 'object') {
    // Card number or another secret set directly as `card` value
    return isCard && (typeof value === 'string' || typeof value === 'number')
      ? '***'
      : value;
  }
  if (ancestors.has(value)) return '[Circular]';
  const isError = value instanceof Error;
  if (!isError && !Array.isArray(value) && !isPlainObject(value)) return value;
  ancestors.add(value);
  let redacted: any;
  if (Array.isArray(value)) {
    redacted = value.map((item) => redact(item, opts, isCard, ancestors));
  } else {
    if (isError) {
      // Keep the prototype (and Axios error flags) for errors
      redacted = Object.create(
        Object.getPrototypeOf(value),
        Object.getOwnPropertyDescriptors(value),
      );
      // V8 `stack` accessor only works on the original error
      Object.defineProperty(redacted, 'stack', {
        value: value.stack,
        writable: true,
        configurable: true,
      });
    } else {
      redacted = {};
    }
    Object.keys(value).forEach((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !('value' in descriptor)) return;
      if (secretKeyRegex.test(key) || (isCard && !cardSafeKeys.includes(key))) {
        delete redacted[key];
        return;
      }
      redacted[key] = opts.maskDocNumber && key === 'doc_number'
        ? maskDocNumber(descriptor.value)
        : redact(descriptor.value, opts, cardKeyRegex.test(key), ancestors);
    });
  }
  ancestors.delete(value);
  return redacted;
};

/**
 * Deep copy of the value without card secrets, safe to log.
 * Handles plain objects, arrays, errors (own properties, e.g. Axios `config.data`)
 * and JSON strings. The input value is never changed.
 */
export const redactCardData = <T = any>(value: T, opts: RedactOptions = {}): T => {
  return redact(value, opts, false, new Set());
};

export default redactCardData;
