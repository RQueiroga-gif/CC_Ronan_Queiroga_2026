module.exports = {
  testEnvironment: 'node',
  globalSetup: '<rootDir>/tests/globalSetup.js',
  globalTeardown: '<rootDir>/tests/globalTeardown.js',
  setupFiles: ['<rootDir>/tests/loadTestEnv.js'],
  testTimeout: 20000,
  testMatch: ['<rootDir>/tests/**/*.test.js'],
  collectCoverageFrom: ['server.js', 'src/**/*.js'],
};
