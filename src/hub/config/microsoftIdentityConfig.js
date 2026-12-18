const values = {
  tenantId: import.meta.env.VITE_MICROSOFT_TENANT_ID || '',
  clientId: import.meta.env.VITE_MICROSOFT_CLIENT_ID || '',
  authorityHost: import.meta.env.VITE_MICROSOFT_AUTHORITY_HOST || '',
  apiScope: import.meta.env.VITE_HBA_API_SCOPE || '',
  apiBaseUrl: import.meta.env.VITE_HBA_API_BASE_URL || '',
};

export const microsoftIdentityConfig = Object.freeze({
  ...values,
  provider: 'MICROSOFT_ENTRA',
  configured: Boolean(
    values.tenantId &&
    values.clientId &&
    values.apiScope &&
    values.apiBaseUrl
  ),
});

export const backendConnection = Object.freeze({
  status: values.apiBaseUrl ? 'CONFIGURATION_ONLY' : 'NOT_CONNECTED',
  baseUrl: values.apiBaseUrl,
});
