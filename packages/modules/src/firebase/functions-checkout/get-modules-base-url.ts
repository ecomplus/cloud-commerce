const MODULES_PATH = '/_api/modules';

const withoutWww = (hostname: string) => hostname.replace(/^www\./, '');

/**
 * Base URL to call the other modules on checkout,
 * by the store domain or the default Firebase Hosting domain.
 */
export const getModulesBaseURL = (
  hostname: string | undefined,
  { domain, projectId, isEmulator }: {
    domain?: string,
    projectId?: string,
    isEmulator?: boolean,
  },
) => {
  if (isEmulator) return `http://127.0.0.1:5000${MODULES_PATH}`;
  const requestHost = hostname?.toLowerCase();
  const storeDomain = domain?.toLowerCase();
  const defaultHost = projectId ? `${projectId}.web.app` : storeDomain;
  if (!defaultHost) return null;
  const isStoreHost = requestHost && (
    requestHost === defaultHost
    || (projectId && requestHost === `${projectId}.firebaseapp.com`)
    || (storeDomain && withoutWww(requestHost) === withoutWww(storeDomain))
  );
  return `https://${isStoreHost ? requestHost : defaultHost}${MODULES_PATH}`;
};

export default getModulesBaseURL;
