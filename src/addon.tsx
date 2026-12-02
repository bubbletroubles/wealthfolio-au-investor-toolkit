import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AddonContext, AddonEnableFunction } from '@wealthfolio/addon-sdk';
import { DataAdapter } from './sdk/adapter';
import { App } from './ui/App';

// The host owns the React root and mounts the route component without the addon
// context, so it is captured at enable time.
let adapter: DataAdapter | undefined;
let addonCtx: AddonContext | undefined;

const AddonRoute = () => (
  <QueryClientProvider client={addonCtx!.api.query.getClient() as QueryClient}>
    <App adapter={adapter!} />
  </QueryClientProvider>
);

const enable: AddonEnableFunction = (ctx) => {
  addonCtx = ctx;
  adapter = new DataAdapter(ctx);

  // Route id must match contributes.routes[].id in manifest.json.
  ctx.router.add({
    id: 'au-investor-toolkit',
    path: '/addons/au-investor-toolkit',
    component: AddonRoute,
  });

  ctx.onDisable(() => {
    adapter = undefined;
    addonCtx = undefined;
  });
};

export default enable;
