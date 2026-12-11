import axios from 'axios';

export const ORDER_ID = 'a1b2c3d4e5f6a7b8c9d0e1f2';

export const CUSTOMER_ID = 'b1b2c3d4e5f6a7b8c9d0e1f2';

export const customer = {
  _id: CUSTOMER_ID,
  display_name: 'Maria',
  main_email: 'maria@example.com',
  name: { given_name: 'Maria', family_name: 'Silva' },
};

export const appData = {
  mailjet_key: 'app-key',
  mailjet_secret: 'app-secret',
  mailjet_from: { name: 'Minha Loja', email: 'loja@example.com' },
  mailjet_templates: [
    { trigger: 'Novo Pedido', id: 111 },
    { trigger: 'Pago', id: 222 },
    { trigger: 'Enviado', id: 333 },
    { trigger: 'Carrinho Abandonado', id: 444 },
  ],
  is_abandoned_after_days: 2,
};

const recordId = (n) => `${n}`.padStart(24, '0');

export const mockRecord = (n, status, hour, isNotified) => ({
  _id: recordId(n),
  status,
  date_time: `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`,
  customer_notified: isNotified,
});

export const mockOrder = (body) => ({
  _id: ORDER_ID,
  number: 1001,
  status: 'open',
  created_at: '2026-12-01T00:00:00.000Z',
  status_link: `https://www.mailjet-test.com.br/app/#/order/${ORDER_ID}`,
  currency_symbol: 'R$',
  buyers: [customer],
  amount: {
    subtotal: 100, freight: 10, discount: 0, total: 110,
  },
  items: [{
    _id: recordId(99),
    product_id: recordId(98),
    sku: 'SKU-1',
    name: 'Produto',
    quantity: 1,
    price: 100,
    picture: { big: { url: 'https://img.example.com/big.jpg' } },
  }],
  ...body,
});

/** Mocks all requests to Mailjet (Axios) and Store API (fetch) */
export const mockRequests = () => {
  const calls = { mailjet: [], api: [] };
  const mocks = {
    /** Receives the message, may return `{ status, data }` */
    mailjet: () => undefined,
    /** Receives `METHOD endpoint`, may return `{ status, data }` */
    api: () => undefined,
  };
  axios.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    const [user, pass] = Buffer.from(config.headers.Authorization.split(' ')[1], 'base64')
      .toString().split(':');
    calls.mailjet.push({
      url: config.baseURL + config.url,
      user,
      pass,
      message: body.Messages[0],
      body,
    });
    const { status = 200, data = { Messages: [{ Status: 'success' }] } } = mocks
      .mailjet(body.Messages[0]) || {};
    const response = {
      status, data, headers: {}, config,
    };
    if (status >= 400) {
      const err = new Error(`Request failed with status code ${status}`);
      throw Object.assign(err, { isAxiosError: true, config, response });
    }
    return response;
  };
  globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
    const endpoint = String(url).replace(/^.*\/v2\/:[^/]+\//, '');
    const key = `${method.toUpperCase()} ${endpoint}`;
    calls.api.push({ key, body: body && JSON.parse(body) });
    let { status, data } = mocks.api(key) || {};
    if (!data && key === `GET customers/${CUSTOMER_ID}`) data = customer;
    status = status || (data ? 200 : 204);
    return new Response(status === 204 ? null : JSON.stringify(data || {}), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { calls, mocks };
};

export const mockEvent = (order, modifiedFields, data = appData) => ({
  evName: 'orders-anyStatusSet',
  apiEvent: {
    resource: 'orders',
    resource_id: ORDER_ID,
    action: 'change',
    modified_fields: modifiedFields,
  },
  apiDoc: order,
  app: { data: {}, hidden_data: data },
});
