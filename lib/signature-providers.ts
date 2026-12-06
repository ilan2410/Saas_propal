export const SIGNATURE_PROVIDER_NAMES = { docuseal: 'DocuSeal', docusign: 'DocuSign' } as const;
export type SignatureProvider = keyof typeof SIGNATURE_PROVIDER_NAMES;

export const DOCUSIGN_AUTH_HOSTS = { demo: 'account-d.docusign.com', production: 'account.docusign.com' } as const;
export type DocusignEnvironment = keyof typeof DOCUSIGN_AUTH_HOSTS;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
