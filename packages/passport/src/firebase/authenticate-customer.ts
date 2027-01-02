import type { Resource, Customers } from '@cloudcommerce/api/types';
import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { logger } from 'firebase-functions/v1';
import api from '@cloudcommerce/api';
import getEnv from '@cloudcommerce/firebase/lib/env';
import config from '@cloudcommerce/firebase/lib/config';
import getNewCustomerBody from './new-customer';

export const findCustomerByEmail = async (
  email: string,
  { docNumber, mustHaveDocNumber }: {
    docNumber?: string,
    mustHaveDocNumber?: boolean,
  } = {},
) => {
  const params: Partial<Record<keyof Customers | `${keyof Customers}~`, string>> = {
    'main_email~': `^${email}$`,
  };
  if (docNumber) {
    params.doc_number = docNumber;
  } else if (mustHaveDocNumber) {
    params['doc_number!'] = 'null';
  }
  const { data } = await api.get('customers', {
    params,
    fields: [
      '_id',
      'main_email',
      'login',
      'enabled',
      'display_name',
      'registry_type',
    ] as const,
  });
  if (data.result.length) {
    return data.result[0];
  }
  return null;
};

type ApiPermissions = Partial<Record<
  Resource | '*',
  ('GET' | 'PATCH')[] | ['all']
>>;

export const generateAccessToken = async (
  customerId: string,
  permissions?: ApiPermissions,
): Promise<{
  customer_id: string,
  access_token: string,
  expires: string,
}> => {
  const { apiAuth } = getEnv();
  const { data } = await api({
    endpoint: 'authenticate',
    method: 'post',
    body: {
      _id: apiAuth.authenticationId,
      api_key: apiAuth.apiKey,
      customer_id: customerId,
      permissions,
    },
  });
  return {
    access_token: data.access_token,
    expires: data.expires,
    customer_id: customerId,
  };
};

const checkFirebaseAuth = async (authToken: string) => {
  const firebaseAuth = getAuth();
  try {
    const firebaseAuthUser = await firebaseAuth.verifyIdToken(authToken);
    return firebaseAuthUser;
  } catch {
    return null;
  }
};

/* Customer tokens are no longer accepted once the store API key is replaced,
so each one is saved along with a fingerprint of the credentials that issued it. */
const getApiAuthHash = () => {
  const { apiAuth: { authenticationId, apiKey } } = getEnv();
  return createHash('sha256')
    .update(`${authenticationId}:${apiKey}`)
    .digest('hex')
    .slice(0, 16);
};

export const getCustomerToken = async (customer: Partial<Customers>) => {
  const customerId = customer._id;
  if (!customerId) return null;
  if (customer.login === false) return null;
  const docRef = getFirestore().doc(`customerTokens/${customerId}`);
  const storedToken = (await docRef.get()).data() as undefined | {
    customer_id: string,
    access_token: string,
    expires: string,
    api_auth_hash?: string,
  };
  const apiAuthHash = getApiAuthHash();
  if (
    storedToken?.expires
    && storedToken.api_auth_hash === apiAuthHash
    && new Date(storedToken.expires).getTime() - Date.now() >= 2 * 60 * 1000
  ) {
    return {
      access_token: storedToken.access_token,
      expires: storedToken.expires,
      customer_id: storedToken.customer_id,
    };
  }
  const permissions: ApiPermissions = { '*': ['all'] };
  if (customer.enabled === false) {
    permissions.orders = ['GET', 'PATCH'];
  }
  const customerToken = await generateAccessToken(customerId, permissions);
  docRef.set({ ...customerToken, api_auth_hash: apiAuthHash }).catch(logger.error);
  return customerToken;
};

export const authenticateWithFirebase = async (firebaseAuthToken: string) => {
  const firebaseAuthUser = await checkFirebaseAuth(firebaseAuthToken);
  if (firebaseAuthUser) {
    const { name, email, email_verified: isEmailVerified } = firebaseAuthUser;
    if (email && isEmailVerified) {
      const foundCustomer = await findCustomerByEmail(email);
      if (foundCustomer) {
        return getCustomerToken(foundCustomer);
      }
      const newCustomerDefaults = config.get().passport?.newCustomer;
      const newCustomerBody = getNewCustomerBody(
        { name, email, email_verified: isEmailVerified },
        newCustomerDefaults,
      );
      const { data: newCustomer } = await api.post('customers', newCustomerBody);
      if (!newCustomerDefaults) {
        return generateAccessToken(newCustomer._id);
      }
      // Respect `login`/`enabled` defaults (may be restricted by store config)
      return getCustomerToken({
        _id: newCustomer._id,
        login: newCustomerBody.login,
        enabled: newCustomerBody.enabled,
      });
    }
    // TODO: Find customer by phone number, generate token if found, otherwise unauthorize
  }
  return null;
};
