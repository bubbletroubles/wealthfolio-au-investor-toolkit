// The packaged dist/addon.js (see vite.config.ts), which has no types of its own.
declare module 'built-addon' {
  const enable: import('@wealthfolio/addon-sdk').AddonEnableFunction;
  export default enable;
}
