const typescript = require('@rollup/plugin-typescript');

module.exports = {
  input: 'event-bus-client/index.ts',
  output: {
    file: 'dist-umd/event-bus-client.js',
    format: 'umd',
    name: 'BusClient',
    sourcemap: true,
  },
  plugins: [
    typescript({ tsconfig: './tsconfig.json', compilerOptions: { module: 'ESNext' } }),
  ],
};
