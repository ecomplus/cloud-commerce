import axios from 'axios';

export type MailjetAuth = { key: string, secret: string };

type MailjetAddress = { Name?: string, Email: string };

// https://dev.mailjet.com/docs/email-api/send-api-v31
export type MailjetMessage = {
  From: MailjetAddress,
  To: MailjetAddress[],
  ReplyTo?: MailjetAddress,
  Subject?: string,
  TemplateID?: number,
  TemplateLanguage?: boolean,
  TemplateErrorDeliver?: boolean,
  TemplateErrorReporting?: MailjetAddress,
  Variables?: Record<string, any>,
  HTMLPart?: string,
};

/* Axios errors are not thrown ahead because they have
the API credentials and customer data on request config */
export class MailjetError extends Error {
  statusCode?: number;
  response?: any;
  isTemplateError: boolean;
  isRetryable: boolean;
  constructor(message: string, statusCode?: number, response?: any) {
    super(message);
    this.name = 'MailjetError';
    this.statusCode = statusCode;
    this.response = response;
    const errors: any[] = response?.Messages?.[0]?.Errors || [];
    // "send-0010": template not found for this account
    this.isTemplateError = errors.some(({ ErrorCode }) => ErrorCode === 'send-0010');
    this.isRetryable = !statusCode || statusCode === 429 || statusCode >= 500;
  }
}

const createAxios = ({ key, secret }: MailjetAuth) => {
  return axios.create({
    baseURL: 'https://api.mailjet.com/v3.1',
    timeout: 20000,
    headers: {
      'accept': 'application/json',
      'content-type': 'application/json',
      'Authorization': 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64'),
    },
  });
};

export const sendMessage = async (auth: MailjetAuth, message: MailjetMessage) => {
  let status: number;
  let data: any;
  try {
    ({ status, data } = await createAxios(auth).post('/send', {
      Messages: [message],
      SandboxMode: false,
    }));
  } catch (err: any) {
    const { response } = err;
    throw new MailjetError(
      response ? `Mailjet responded ${response.status}` : `Mailjet request error: ${err.message}`,
      response?.status,
      response?.data,
    );
  }
  const result = data?.Messages?.[0];
  if (result?.Status === 'error') {
    throw new MailjetError('Mailjet message error', result.Errors?.[0]?.StatusCode || status, data);
  }
  return result;
};

export default sendMessage;
