import type { CmsStoreData } from '../../decap-cms/collections/get-configs-coll';
import Deepmerge from '@fastify/deepmerge';
import api from '@cloudcommerce/api';
import afetch from '../../helpers/afetch';
import _getCmsConfig from '../../decap-cms/get-cms-config';
import createPreviewComponent from '../../decap-cms/create-preview-component';

(window as any)._getCmsConfig = _getCmsConfig;

let cmsConfig: Record<string, any> = {};
const initCmsWithPreview = () => {
  const { createClass, h, CMS } = window as any;
  (window as any)._cmsConfig = cmsConfig;
  CMS.init({ config: cmsConfig });
  if (createClass && h) {
    const Preview = createPreviewComponent({
      createClass,
      h,
      cmsConfig,
    });
    cmsConfig.collections.forEach(({ name, files }) => {
      const char = name.charAt(0);
      if (char === '_' || char === '.') return;
      if (files) {
        files.forEach((file: Record<string, any>) => {
          CMS.registerPreviewTemplate(file.name, Preview);
        });
        return;
      }
      CMS.registerPreviewTemplate(name, Preview);
    });
  }
};

const cmsAuthBaseUrl = 'https://ecomplus.app/api/cms-auth';
const decapVersion = '3.20.0';
const decapIntegrity = 'sha384-HwuwUUFG7xQ+KVx/w3JXTR0f8lFB70dK+z1dLpZcbwrE2d8r6b18AxDgX4iuUl12';
const decapUserKey = 'decap-cms-user';
const returnRouteKey = 'cms-return-route';
const pendingLoginKey = 'cms-login-pending';

const isCmsPage = !import.meta.env.SSR
  && /^\/admin(\/|$)/.test(window.location.pathname);
// Decap CMS route, as `#/collections/pages/entries/home`
const isCmsRoute = (route: unknown): route is string => typeof route === 'string'
  && route.length < 1024
  && /^#\/[\w\-./~%:@!$&'()*+,;=?]*$/.test(route);

// Single use code of the GitHub login (2 minutes), read and removed from the URL, the
// history and the page session before anything else uses it; taken only in the tab that
// started the login, never from a link someone else sent
let cmsLoginCode: string | null = null;
let isLoginRefused = false;
if (isCmsPage && window.location.hash.startsWith('#cms_code=')) {
  let route: string | null = null;
  try {
    // login started here in the last 15 minutes
    const startedAt = Number(window.sessionStorage.getItem(pendingLoginKey));
    if (startedAt > 0 && Date.now() - startedAt < 15 * 60 * 1000) {
      cmsLoginCode = window.location.hash.slice(10);
      route = window.sessionStorage.getItem(returnRouteKey);
    } else {
      isLoginRefused = true;
    }
    window.sessionStorage.removeItem(pendingLoginKey);
    window.sessionStorage.removeItem(returnRouteKey);
  } catch {
    // no login started here
  }
  window.history.replaceState(
    window.history.state,
    document.title,
    `${window.location.pathname}${window.location.search}${isCmsRoute(route) ? route : ''}`,
  );
  const { $storefront } = window as any;
  if ($storefront?.url) $storefront.url = new URL(window.location.href);
} else if (isCmsPage && !window.opener) {
  try {
    // a login left unfinished here is not taken later
    window.sessionStorage.removeItem(pendingLoginKey);
  } catch {
    //
  }
}

// The CMS session lives in this page memory only: never in the origin storage, which the
// storefront pages (custom code, third-party scripts) can read
let cmsUser: string | null = null;
let cmsToken: string | null = null;
let cmsExpiryTimer: ReturnType<typeof setTimeout> | undefined;
// Decap CMS also drops its user when restoring it fails (a network error): the session is
// revoked only on a logout after Decap CMS signed in with it
let isCmsSessionUsed = false;

const revokeCmsSession = (token: string | null) => {
  if (!token || !token.startsWith('ecms_')) return;
  fetch(`${cmsAuthBaseUrl}/logout`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ store_id: window.ECOM_STORE_ID }),
    keepalive: true,
  }).catch(() => null);
};

const clearCmsSession = (revoke: boolean) => {
  const token = cmsToken;
  cmsUser = null;
  cmsToken = null;
  clearTimeout(cmsExpiryTimer);
  if (revoke && isCmsSessionUsed) revokeCmsSession(token);
  isCmsSessionUsed = false;
};

// Only for the platform backend (ecomplus.app session): a store backend with its own OAuth
// keeps Decap CMS default storage
let isMemoryUser = true;
let removeStoredUser: (onlyCmsSession?: boolean) => void = () => {};

if (isCmsPage) {
  const { getItem, setItem, removeItem } = Storage.prototype;
  removeStoredUser = (onlyCmsSession) => {
    try {
      // a session stored by an older version of this page
      const storedUser = getItem.call(window.localStorage, decapUserKey);
      if (storedUser !== null) {
        const { token } = JSON.parse(storedUser);
        const isCmsSession = typeof token === 'string' && token.startsWith('ecms_');
        if (onlyCmsSession && !isCmsSession) return;
        removeItem.call(window.localStorage, decapUserKey);
        if (isCmsSession) revokeCmsSession(token);
      }
    } catch {
      // nothing stored
    }
  };
  // Decap CMS keeps its user through localStorage get/set/removeItem only
  const isUserKey = (storage: Storage, key: unknown) => {
    return isMemoryUser && key === decapUserKey && storage === window.localStorage;
  };
  Storage.prototype.getItem = function getItemCms(this: Storage, key: string) {
    if (isUserKey(this, key)) return cmsUser;
    return getItem.call(this, key);
  };
  Storage.prototype.setItem = function setItemCms(this: Storage, key: string, value: string) {
    if (isUserKey(this, key)) {
      // stored by Decap CMS once signed in
      cmsUser = String(value);
      isCmsSessionUsed = true;
      return;
    }
    setItem.call(this, key, value);
  };
  // Decap CMS logout: also end the session on ecomplus.app
  Storage.prototype.removeItem = function removeItemCms(this: Storage, key: string) {
    if (isUserKey(this, key)) {
      // not revoked when restoring it failed (a network error), it expires on its own
      clearCmsSession(true);
      return;
    }
    removeItem.call(this, key);
  };
}

// GitHub login returns only to the store domain
const getStoreDomain = () => {
  const { domain } = (window as any).$storefront?.settings || {};
  return typeof domain === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain)
    ? domain.toLowerCase()
    : null;
};

const showCmsNotice = (text: string, withLoginLink?: boolean) => {
  document.getElementById('cms-login-notice')?.remove();
  const box = document.createElement('div');
  box.id = 'cms-login-notice';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;z-index:99999;left:50%;bottom:24px;'
    + 'transform:translateX(-50%);max-width:90vw;padding:12px 16px;border-radius:6px;'
    + 'background:#1f2328;color:#fff;font:14px/1.5 system-ui,sans-serif;'
    + 'box-shadow:0 4px 16px rgba(0,0,0,.3)';
  box.textContent = `${text} `;
  if (withLoginLink) {
    const link = document.createElement('a');
    link.href = '#';
    link.textContent = 'Entrar de novo com o GitHub';
    link.style.cssText = 'color:#8cc4ff;font-weight:600';
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      // eslint-disable-next-line no-use-before-define
      startCmsLogin();
    });
    box.appendChild(link);
  }
  document.body.appendChild(box);
};

const startCmsLogin = () => {
  const route = isCmsRoute(window.location.hash) ? window.location.hash : '';
  const domain = getStoreDomain();
  if (domain && window.location.hostname !== domain) {
    // on another host serving this page: sign in from the store domain, same CMS route
    window.location.href = `https://${domain}/admin/?cms_login=${window.ECOM_STORE_ID}${route}`;
    return true;
  }
  try {
    // the login returns to a new page: page memory (storage blocked) does not survive it
    if ((window.sessionStorage as any).memoryFallback) throw new Error('No session storage');
    // each attempt replaces the previous one
    window.sessionStorage.setItem(pendingLoginKey, `${Date.now()}`);
    if (route) {
      window.sessionStorage.setItem(returnRouteKey, route);
    } else {
      window.sessionStorage.removeItem(returnRouteKey);
    }
  } catch {
    showCmsNotice('Não foi possível iniciar o login: este navegador bloqueou o'
      + ' armazenamento da sessão. Libere o armazenamento do site e tente de novo.');
    return false;
  }
  const url = new URL(cmsAuthBaseUrl);
  url.searchParams.set('store_id', `${window.ECOM_STORE_ID}`);
  url.searchParams.set('redirect', `${window.location.origin}/admin/`);
  window.location.href = url.toString();
  return true;
};

const showCmsSessionExpired = () => {
  clearCmsSession(false);
  showCmsNotice('Sua sessão no CMS expirou.', true);
};

// Started at once, while Decap CMS downloads
const exchangingCode = cmsLoginCode
  ? afetch(`${cmsAuthBaseUrl}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ store_id: window.ECOM_STORE_ID, code: cmsLoginCode }),
  })
    .then(async (res) => {
      const data = res.ok ? await res.json() : null;
      if (typeof data?.token !== 'string' || !data.token.startsWith('ecms_')) {
        isLoginRefused = true;
        return;
      }
      cmsToken = data.token;
      // restored by the CMS on init, as after its own login
      cmsUser = JSON.stringify({
        token: cmsToken,
        backendName: 'github',
        login: data.login,
        name: data.name,
      });
      const expiresIn = Date.parse(data.expires_at) - Date.now();
      if (expiresIn > 0) {
        // only a notice: the local clock may be off, the session error clears it
        cmsExpiryTimer = setTimeout(() => {
          showCmsNotice('Sua sessão no CMS expirou.', true);
        }, expiresIn);
      }
    })
    .catch((err) => {
      // the CMS still opens, on its login screen
      isLoginRefused = true;
      console.error(err);
    })
  : null;
cmsLoginCode = null;

const authAndInitCms = async (storeData: CmsStoreData) => {
  const {
    location,
    ECOM_STORE_ID,
    GIT_REPO,
    CMS_CUSTOM_CONFIG,
  } = window;
  const getCmsConfig = ((window as any).getCmsConfig || _getCmsConfig) as
    typeof _getCmsConfig;
  cmsConfig = await getCmsConfig({ storeData });
  if (CMS_CUSTOM_CONFIG) {
    const deepmerge = Deepmerge();
    cmsConfig = deepmerge(cmsConfig, CMS_CUSTOM_CONFIG);
  }
  if (import.meta.env.DEV) {
    cmsConfig.local_backend = true;
    cmsConfig.backend = {
      repo: GIT_REPO || 'ecomplus/store',
      name: 'git-gateway',
    };
    initCmsWithPreview();
    return;
  }
  await exchangingCode;
  // A store backend of its own (own OAuth `base_url`, or another backend) is kept as
  // configured, and never gets the ecomplus.app session
  const customBackend = cmsConfig.backend || {};
  if (customBackend.base_url || (customBackend.name && customBackend.name !== 'github')) {
    clearCmsSession(true);
    removeStoredUser(true);
    isMemoryUser = false;
  } else {
    removeStoredUser();
    if (isLoginRefused) {
      showCmsNotice('O login não foi concluído ou expirou.', true);
    }
    const {
      repo,
      branch,
      squash_merges: squashMerges,
      commit_messages: commitMessages,
      cms_label_prefix: cmsLabelPrefix,
      preview_context: previewContext,
    } = cmsConfig.backend || {};
    const apiRoot = `https://ecomplus.app/api/${ECOM_STORE_ID}/git/github`;
    cmsConfig.backend = {
      repo: repo || GIT_REPO || '_owner/_name',
      branch: branch || 'main',
      squash_merges: squashMerges !== undefined ? squashMerges : true,
      commit_messages: {
        create: 'Create {{collection}} “{{slug}}”',
        update: 'Update {{collection}} “{{slug}}”',
        delete: 'Delete {{collection}} “{{slug}}”',
        uploadMedia: 'Upload “{{path}}”',
        deleteMedia: '[skip ci] Delete “{{path}}”',
        openAuthoring: '{{message}}',
        ...commitMessages,
      },
      ...(cmsLabelPrefix ? { cms_label_prefix: cmsLabelPrefix } : {}),
      ...(previewContext ? { preview_context: previewContext } : {}),
      // Fixed after any custom config: the CMS session goes to ecomplus.app only
      name: 'github',
      api_root: apiRoot,
      base_url: location.origin,
      auth_endpoint: location.pathname, // self, emulated popup below
      use_graphql: false,
      open_authoring: false,
    };
    if (cmsConfig.publish_mode === undefined) {
      cmsConfig.publish_mode = 'editorial_workflow';
    }
    if (!cmsToken && !window.opener) {
      const url = new URL(location.href);
      const fromStoreId = url.searchParams.get('cms_login');
      if (fromStoreId) {
        // login started on another host, once, for this same store
        url.searchParams.delete('cms_login');
        window.history.replaceState(window.history.state, document.title, url.toString());
        if (fromStoreId !== `${ECOM_STORE_ID}`) {
          showCmsNotice('O domínio configurado para a loja (domain, em settings.json) abre'
            + ' outra loja: corrija a configuração para entrar no CMS.');
        } else if (location.hostname !== getStoreDomain()) {
          showCmsNotice('O domínio configurado para a loja (domain, em settings.json)'
            + ' redireciona para outro endereço: corrija a configuração para entrar no CMS.');
        } else if (startCmsLogin()) {
          return;
        }
      }
    }
    // An expired or revoked session (error 1010 from ecomplus.app): sign in again, without
    // losing the page
    const { fetch: _fetch } = window;
    window.fetch = async (input, init) => {
      const res = await _fetch(input, init);
      if (cmsToken) {
        let url = '';
        if (typeof input === 'string') url = input;
        else if (input instanceof URL) url = input.href;
        else if (input instanceof Request) url = input.url;
        if (url.startsWith(`${apiRoot}/`)) {
          if (res.status === 401) {
            res.clone().json()
              .then((body) => {
                if (body?.error_code === 1010) showCmsSessionExpired();
              })
              .catch(() => null);
          }
        }
      }
      return res;
    };
    // Ref.: https://github.com/decaporg/decap-cms/blob/e93c94f1ce707719dfb7750af82b17c38b461831/packages/decap-cms-lib-auth/src/netlify-auth.js#L46
    // "Login with GitHub": the session from this page login, or a new GitHub login
    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin || event.data !== 'authorizing:github') return;
      if (!cmsToken) {
        startCmsLogin();
        return;
      }
      window.postMessage(
        `authorization:github:success:${JSON.stringify({
          token: cmsToken,
          provider: 'github',
        })}`,
        location.origin,
      );
    }, false);
  }
  initCmsWithPreview();
};

if (!import.meta.env.SSR) {
  (window as any).CMS_MANUAL_INIT = true;
  if (window.opener?.location.hostname === window.location.hostname) {
    // Emulating GitHub OAuth popup
    window.opener.postMessage('authorizing:github', window.location.origin);
    window.close();
  } else {
    const storeData: CmsStoreData = {};
    const promises = ([
      'categories',
      'brands',
      'collections',
      'products',
    ] as const).map(async (resource) => {
      const isProducts = resource === 'products';
      return api.get(resource, {
        limit: isProducts ? 10 : 1000,
        sort: isProducts ? ['-sales'] : undefined,
        fields: ['_id', 'name', 'slug'] as const,
      }).then(({ data }) => {
        storeData[resource] = data.result;
      });
    });
    const startCms = async () => {
      // the catalog only fills CMS options: it never keeps the CMS closed
      await Promise.allSettled(promises);
      (['categories', 'brands', 'collections', 'products'] as const).forEach((resource) => {
        if (!storeData[resource]) storeData[resource] = [];
      });
      authAndInitCms(storeData);
    };
    if (isCmsPage) {
      if (window.CMS) {
        startCms();
      } else {
        const cmsScript = document.createElement('script');
        cmsScript.src = `https://unpkg.com/decap-cms@${decapVersion}/dist/decap-cms.js`;
        cmsScript.integrity = decapIntegrity;
        cmsScript.crossOrigin = 'anonymous';
        cmsScript.onload = startCms;
        cmsScript.onerror = () => {
          showCmsNotice('Não foi possível carregar o CMS. Confira a conexão e recarregue a'
            + ' página.');
        };
        document.body.appendChild(cmsScript);
      }
    } else {
      (window as any).initCMS = startCms;
    }
  }
}
