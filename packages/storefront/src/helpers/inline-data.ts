/**
 * Serialize any value to inline scripts, as JS expression or JSON.
 */
export const toInlineJSON = (value: any) => String(JSON.stringify(value))
  .replace(/</g, '\\u003c')
  .replace(/>/g, '\\u003e')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

const htmlEntities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\'': '&#39;',
};

export const escapeHTML = (text: any) => String(text)
  .replace(/[&<>"']/g, (char) => htmlEntities[char]);

export default toInlineJSON;
