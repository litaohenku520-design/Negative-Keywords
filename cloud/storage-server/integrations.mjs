const PROVIDERS = Object.freeze([
  {
    id: 'amazon-sp-api',
    name: 'Amazon Selling Partner API',
    category: 'amazon',
    authModel: 'Login with Amazon OAuth 2.0',
    plannedDataDomains: ['orders', 'inventory', 'reports'],
    prerequisites: [
      'Register a private SP-API application and authorize the seller account.',
      'Confirm marketplace, requested roles, and operation-specific rate limits.',
    ],
  },
  {
    id: 'amazon-ads-api',
    name: 'Amazon Ads API',
    category: 'amazon',
    authModel: 'Login with Amazon OAuth 2.0',
    plannedDataDomains: ['campaigns', 'advertising-reports'],
    prerequisites: [
      'Obtain Amazon Ads API access and authorize the advertiser profile.',
      'Confirm profile, region, report types, and operation-specific rate limits.',
    ],
  },
  {
    id: 'saihu-open-api',
    name: 'Saihu ERP Open API',
    category: 'erp',
    authModel: 'Saihu API account (App ID and App Secret)',
    plannedDataDomains: ['sales-inventory', 'replenishment', 'shipment-tracking'],
    prerequisites: [
      'Enable Saihu Open API and grant the required read permissions.',
      'Confirm the official API base URL, endpoint schemas, pagination, and rate limits.',
      'Allow-list the Discover amzn server public IP in Saihu.',
    ],
  },
]);

export function getIntegrationProvider(providerId) {
  return PROVIDERS.find((provider) => provider.id === providerId) || null;
}

export function getStoreIntegrations(storeId) {
  return {
    store: storeId,
    apiVersion: 'v1',
    credentialScope: 'per-store',
    credentialStore: 'not-connected',
    integrations: PROVIDERS.map((provider) => ({
      ...provider,
      status: 'reserved',
      implemented: false,
      credentialsConfigured: false,
      syncEnabled: false,
    })),
  };
}

export function integrationNotReady(storeId, providerId) {
  const provider = getIntegrationProvider(providerId);
  if (!provider) return null;
  return {
    error: 'CONNECTOR_NOT_IMPLEMENTED',
    message: 'This connector is reserved but not active. No upstream API request was made.',
    store: storeId,
    provider: provider.id,
    status: 'reserved',
    externalRequestMade: false,
  };
}
