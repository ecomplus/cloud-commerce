import assert from 'node:assert';
import test, { describe } from 'node:test';
import { findTemplateId, getAddresses } from '../lib/util/get-mail-config.js';
import { fillCart, fillOrder } from '../lib/util/fill-variables.js';
import { mockOrder } from './helpers.mjs';

describe('Merchant templates', () => {
  // Same options listed for `mailjet_templates` on app settings
  const options = {
    'Carrinho Abandonado': 'abandoned_cart',
    'Novo Pedido': 'new_order',
    'Pendente': 'pending',
    'Sobre Analise': 'under_analysis',
    'Autorizado': 'authorized',
    'Não Autorizado': 'unauthorized',
    'Pago': 'paid',
    'Em Disputa': 'in_dispute',
    'Devolvido': 'refunded',
    'Cancelado': 'voided',
    'Fatura Emitida': 'invoice_issued',
    'Em Produção': 'in_production',
    'Em Separação': 'in_separation',
    'Pronto para Envio': 'ready_for_shipping',
    'Enviado': 'shipped',
    'Entregue': 'delivered',
    'Voltou para Troca': 'returned_for_exchange',
    'Recebido para Troca': 'received_for_exchange',
    'Retornado': 'returned',
  };
  const labels = Object.keys(options);
  const templates = labels.map((trigger, i) => ({ trigger, id: i + 1 }));

  test('finds the template for all options on app settings', () => {
    labels.forEach((label, i) => {
      const id = findTemplateId({ mailjet_templates: templates }, options[label]);
      assert.strictEqual(id, i + 1, label);
    });
  });

  test('also finds template saved with trigger key, ignores without ID', () => {
    const find = (template) => findTemplateId({ mailjet_templates: [template] }, 'paid');
    assert.strictEqual(find({ trigger: 'paid', id: 5 }), 5);
    assert.strictEqual(find({ trigger: 'Pago' }), undefined);
    assert.strictEqual(find({ trigger: 'Pendente', id: 5 }), undefined);
  });

  test('no template for statuses out of app settings options', () => {
    assert.strictEqual(
      findTemplateId({ mailjet_templates: [{ id: 5 }, ...templates] }, 'partially_paid'),
      undefined,
    );
    assert.strictEqual(findTemplateId({}, 'paid'), undefined);
  });

  test('sender defaults to store name and e-com.club address', () => {
    const { from, merchant } = getAddresses({}, { name: 'Loja', contact_email: 'c@loja.com' });
    assert.deepStrictEqual(from, { Name: 'Loja', Email: 'noreply@e-com.club' });
    assert.deepStrictEqual(merchant, { Name: 'Loja', Email: 'c@loja.com' });
  });
});

describe('Template variables', () => {
  test('keeps order data and fills the missing fields', () => {
    const order = mockOrder({ metafields: [{ namespace: 'x', value: 1 }], flags: ['a'] });
    const original = structuredClone(order);
    const variables = fillOrder(order);
    assert.strictEqual(variables.items[0].picture.big.url, 'https://img.example.com/big.jpg');
    assert.strictEqual(variables.items[0].picture.small.url, '');
    assert.strictEqual(variables.items[0].gift_wrap.label, '');
    assert.strictEqual(variables.amount.total, 110);
    assert.strictEqual(variables.amount.discount, 0);
    assert.strictEqual(variables.notes, '');
    assert.deepStrictEqual(variables.flags, ['a']);
    // Blank objects, so it doesn't break `for` loops and nested fields on templates
    assert.strictEqual(variables.shipping_lines.length, 1);
    assert.strictEqual(variables.shipping_lines[0].to.street, '');
    assert.strictEqual(variables.shipping_lines[0].tracking_codes[0].link, '');
    assert.strictEqual(variables.shipping_lines[0].delivery_time.days, '');
    assert.deepStrictEqual(order, original);
  });

  test('keeps cart data and fills the missing fields', () => {
    const variables = fillCart({ subtotal: 50, items: [{ name: 'Produto', price: 50 }] });
    assert.strictEqual(variables.subtotal, 50);
    assert.strictEqual(variables.items[0].name, 'Produto');
    assert.strictEqual(variables.items[0].picture.big.url, '');
    assert.strictEqual(variables.permalink, '');
  });
});
