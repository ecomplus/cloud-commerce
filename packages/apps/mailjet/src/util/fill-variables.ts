import { join as joinPath } from 'node:path';
import { readFileSync } from 'node:fs';
import url from 'node:url';

const __dirname = url.fileURLToPath(new URL('.', import.meta.url));

const readAsset = (filename: string) => JSON.parse(
  readFileSync(joinPath(__dirname, `../../assets/${filename}`), 'utf8'),
);

const isObject = (value: any) => typeof value === 'object' && value !== null;

/* Mailjet fails rendering templates with any missing variable, so all fields from
order/cart model must be always sent, empty when undefined. Empty lists of objects
are sent with one blank object, keeping the same variables as sent by the V1 app. */
const fill = (value: any, blank: any): any => {
  // Null is a missing variable for Mailjet too, nested fields must be filled
  if (value === null) return fill(undefined, blank);
  if (Array.isArray(blank)) {
    if (Array.isArray(value) && value.length) {
      return blank.length ? value.map((item) => fill(item, blank[0])) : value;
    }
    return blank.map((item) => fill(undefined, item));
  }
  if (isObject(blank)) {
    const filled: Record<string, any> = isObject(value) ? { ...value } : {};
    Object.keys(blank).forEach((field) => {
      filled[field] = fill(filled[field], blank[field]);
    });
    return filled;
  }
  return value === undefined ? blank : value;
};

const orderVariables = readAsset('order-variables.json');
const cartVariables = readAsset('cart-variables.json');

/* Internal store and buyer device data, not needed on emails and must not be stored by
Mailjet, sent blank to keep templates with these variables rendering */
const PRIVATE_ORDER_FIELDS = [
  'staff_notes',
  'hidden_metafields',
  'private_metafields',
  'client_ip',
  'browser_ip',
  'client_user_agent',
];

export const fillOrder = (order: Record<string, any>) => {
  const publicOrder = { ...order };
  PRIVATE_ORDER_FIELDS.forEach((field) => {
    delete publicOrder[field];
  });
  return fill(publicOrder, orderVariables);
};

export const fillCart = (cart: Record<string, any>) => fill(cart, cartVariables);
