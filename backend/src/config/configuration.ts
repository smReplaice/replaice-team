export default () => ({
  port: Number(process.env.PORT || 4000),
  company: {
    name: process.env.COMPANY_NAME || 'Replaice Technology Pvt Ltd',
    product: process.env.PRODUCT_NAME || 'Replaice Team',
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret',
    accessTtl: process.env.JWT_ACCESS_TTL || '900s',
    refreshTtl: process.env.JWT_REFRESH_TTL || '7d',
  },
  s3: {
    bucket: process.env.S3_BUCKET || '',
    region: process.env.S3_REGION || 'ap-south-1',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  },
  beacon: {
    url: process.env.BEACON_API_URL || 'https://beacon.replaice.co/api/v1/threads',
    token: process.env.BEACON_API_TOKEN || '',
    fromName: process.env.BEACON_FROM_NAME || 'Replaice-Team-HR',
    domainNumber: Number(process.env.BEACON_DOMAIN_NUMBER || 2),
    serviceName: process.env.BEACON_SERVICE_NAME || 'Replaice Team',
    timeoutMs: Number(process.env.BEACON_TIMEOUT_MS || 10000),
    // Every outbound email is CC'd to this address (compliance archive).
    ccAll: process.env.BEACON_CC_ALL || 'career@replaice.co',
  },
  emailTestAllowlist: (process.env.EMAIL_TEST_ALLOWLIST || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  appPublicUrl: process.env.APP_PUBLIC_URL || 'http://localhost:5173',
});
