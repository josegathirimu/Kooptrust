module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['<rootDir>/jest.setup.js'],
  testTimeout: 60000, // the first render compiles the whole app
  // The navigation and Stellar packages ship ES modules, so Babel has to compile them for Jest.
  transformIgnorePatterns: [
    'node_modules/(?!(@react-native|react-native|@react-navigation|@stellar|@noble)/|react-native-)',
  ],
};
