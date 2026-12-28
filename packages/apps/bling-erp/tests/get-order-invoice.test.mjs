import assert from 'node:assert';
import test, { describe } from 'node:test';
import getOrderInvoice from '../lib/integration/helpers/get-order-invoice.js';
import parseOrderFromBling from '../lib/integration/parsers/order-from-bling.js';

const accessKey = '35260712345678000199550010000001231000001234';
// Formato real de `GET /pedidos/vendas/{id}` na API v3: só o ID da nota
const blingOrder = { numero: 10, numeroLoja: '1042', notaFiscal: { id: 77 } };
const nfe = {
  id: 77,
  numero: '000123',
  serie: 1,
  situacao: 5,
  chaveAcesso: accessKey,
  dataEmissao: '2026-12-28 09:12:00',
};

const createBling = (response = nfe) => {
  const calls = [];
  return {
    calls,
    async get(url) {
      calls.push(url);
      if (response instanceof Error) throw response;
      return { data: { data: response } };
    },
  };
};

const importInvoice = async (bling, shippingLine, orderChanges = {}) => {
  const bOrder = { ...blingOrder, ...orderChanges };
  bOrder.nota = await getOrderInvoice(bling, bOrder, shippingLine);
  return parseOrderFromBling(bOrder, [shippingLine]);
};

describe('Import Bling order invoice', async () => {
  test('Get invoice by ID and save number, serial, access key and date', async () => {
    const bling = createBling();
    const { shipping_lines: [line] } = await importInvoice(bling, {});
    assert.deepStrictEqual(bling.calls, ['/nfe/77']);
    assert.deepStrictEqual(line.invoices, [{
      number: '000123',
      serial_number: '1',
      access_key: accessKey,
      issued_at: '2026-12-28T12:12:00.000Z',
    }]);
  });

  test('Fill access key of manually set invoice without duplicating', async () => {
    const { shipping_lines: [line] } = await importInvoice(createBling(), {
      invoices: [{ number: '123' }],
    });
    assert.deepStrictEqual(line.invoices, [{ number: '123', access_key: accessKey }]);
  });

  test('Skip request when invoice is complete, missing or order has no store number', async () => {
    const bling = createBling();
    const complete = { invoices: [{ number: '9', access_key: accessKey }] };
    assert.deepStrictEqual(await importInvoice(bling, complete), {});
    assert.deepStrictEqual(await importInvoice(bling, {}, { notaFiscal: { id: 0 } }), {});
    assert.deepStrictEqual(await importInvoice(bling, {}, { notaFiscal: undefined }), {});
    assert.deepStrictEqual(await importInvoice(bling, {}, { numeroLoja: '' }), {});
    assert.strictEqual(await getOrderInvoice(bling, blingOrder, undefined), undefined);
    assert.deepStrictEqual(bling.calls, []);
  });

  test('Ignore pending, canceled, rejected or keyless invoice', async () => {
    const changes = [{ situacao: 1 }, { situacao: 2 }, { situacao: 4 }, { chaveAcesso: '' }];
    const results = await Promise.all(changes.map((change) => {
      return importInvoice(createBling({ ...nfe, ...change }), {});
    }));
    results.forEach((result) => assert.deepStrictEqual(result, {}));
  });

  test('Invoice error does not lose tracking code', async () => {
    const err = new Error('Forbidden');
    err.response = { status: 403 };
    const result = await importInvoice(createBling(err), {}, {
      transporte: { volumes: [{ codigoRastreamento: 'AA1' }] },
    });
    assert.strictEqual(result.shipping_lines[0].tracking_codes[0].code, 'AA1');
    assert.strictEqual(result.shipping_lines[0].invoices, undefined);
  });

  test('Invalid issue date is ignored', async () => {
    const bling = createBling({ ...nfe, dataEmissao: '0000-00-00 00:00:00' });
    const { shipping_lines: [line] } = await importInvoice(bling, {});
    assert.strictEqual('issued_at' in line.invoices[0], false);
  });
});
