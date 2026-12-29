type PreviewableConfig = {
  domain: any,
  primaryColor: any,
  secondaryColor: any,
  settings: Record<string, any>,
  getContent: (filename: any) => any,
};

/**
 * Draft content sent by the CMS live preview (`/admin` iframe).
 */
export const parsePreviewContents = (
  searchParams: URLSearchParams,
  headers: Headers,
) => {
  const contents: Record<string, Record<string, any>> = Object.create(null);
  if (
    headers.get('sec-fetch-site') !== 'same-origin'
    || headers.get('sec-fetch-dest') !== 'iframe'
  ) {
    return contents;
  }
  searchParams.forEach((value, param) => {
    if (!param.startsWith('content:')) return;
    try {
      const content = JSON.parse(value);
      if (typeof content === 'object' && content) {
        contents[param.slice('content:'.length)] = content;
      }
    } catch {
      //
    }
  });
  return contents;
};

/**
 * Returns a new config object with draft content for the current request.
 */
export const withPreviewContents = <T extends PreviewableConfig>(
  config: T,
  contents: Record<string, Record<string, any>>,
): T => {
  if (!Object.keys(contents).length) return config;
  const settings = contents.settings || config.settings;
  const primaryColor = contents.settings?.primaryColor || config.primaryColor;
  return {
    ...config,
    settings,
    primaryColor,
    secondaryColor: contents.settings
      ? contents.settings.secondaryColor || primaryColor
      : config.secondaryColor,
    getContent: (filename: string) => {
      if (filename === 'settings') return settings;
      const content = contents[filename];
      return content ? Promise.resolve(content) : config.getContent(filename);
    },
  };
};
