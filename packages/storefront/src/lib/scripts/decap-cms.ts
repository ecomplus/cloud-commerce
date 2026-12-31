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

// Single use code of the GitHub login (2 minutes), read and removed from the URL and
// history before Decap CMS loads
let cmsLoginCode: string | null = null;
if (!import.meta.env.SSR && window.location.hash.startsWith('#cms_code=')) {
  cmsLoginCode = window.location.hash.slice(10);
  window.history.replaceState(
    window.history.state,
    document.title,
    `${window.location.pathname}${window.location.search}`,
  );
}

const getCmsLoginUrl = () => {
  const url = new URL(cmsAuthBaseUrl);
  url.searchParams.set('store_id', `${window.ECOM_STORE_ID}`);
  url.searchParams.set('redirect', `${window.location.origin}/admin/`);
  return url.toString();
};

const decapUserKey = 'decap-cms-user';
let cmsToken: string | null = null;

// Decap CMS logout only removes its stored user: also end the session on ecomplus.app
const revokeOnLogout = () => {
  const { removeItem } = Storage.prototype;
  Storage.prototype.removeItem = function removeItemAndRevoke(this: Storage, key: string) {
    if (this === window.localStorage && key === decapUserKey) {
      let token = cmsToken;
      try {
        token = JSON.parse(this.getItem(key) || '{}').token || token;
      } catch {
        // keep the page token
      }
      cmsToken = null;
      if (typeof token === 'string' && token.startsWith('ecms_')) {
        fetch(`${cmsAuthBaseUrl}/logout`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ store_id: window.ECOM_STORE_ID }),
          keepalive: true,
        }).catch(() => null);
      }
    }
    return removeItem.call(this, key);
  };
};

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
  // A backend with its own `base_url` (own OAuth) is kept as configured
  if (!cmsConfig.backend?.base_url) {
    const {
      repo,
      branch,
      squash_merges: squashMerges,
      commit_messages: commitMessages,
      cms_label_prefix: cmsLabelPrefix,
      preview_context: previewContext,
    } = cmsConfig.backend || {};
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
      api_root: `https://ecomplus.app/api/${ECOM_STORE_ID}/git/github`,
      base_url: location.origin,
      auth_endpoint: location.pathname, // self, emulated popup below
      use_graphql: false,
      open_authoring: false,
    };
    if (cmsConfig.publish_mode === undefined) {
      cmsConfig.publish_mode = 'editorial_workflow';
    }
    revokeOnLogout();
    if (cmsLoginCode) {
      const code = cmsLoginCode;
      cmsLoginCode = null;
      try {
        const res = await afetch(`${cmsAuthBaseUrl}/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ store_id: ECOM_STORE_ID, code }),
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.token === 'string') {
            cmsToken = data.token;
            // restored by the CMS on init, as after its own login
            window.localStorage.setItem(decapUserKey, JSON.stringify({
              token: cmsToken,
              backendName: 'github',
              login: data.login,
              name: data.name,
            }));
          }
        }
      } catch (err) {
        // the CMS still opens, on its login screen
        console.error(err);
      }
    }
    // Ref.: https://github.com/decaporg/decap-cms/blob/e93c94f1ce707719dfb7750af82b17c38b461831/packages/decap-cms-lib-auth/src/netlify-auth.js#L46
    // "Login with GitHub": the session from this page login, or a new GitHub login
    window.addEventListener('message', (event) => {
      if (event.origin !== location.origin || event.data !== 'authorizing:github') return;
      if (!cmsToken) {
        location.href = getCmsLoginUrl();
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
      await Promise.all(promises);
      authAndInitCms(storeData);
    };
    if (window.location.pathname.startsWith('/admin/')) {
      if (window.CMS) {
        startCms();
      } else {
        const cmsScript = document.createElement('script');
        cmsScript.src = `https://unpkg.com/decap-cms@${decapVersion}/dist/decap-cms.js`;
        cmsScript.integrity = decapIntegrity;
        cmsScript.crossOrigin = 'anonymous';
        cmsScript.onload = startCms;
        document.body.appendChild(cmsScript);
      }
    } else {
      (window as any).initCMS = startCms;
    }
  }
}
