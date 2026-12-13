import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AddonContext, AddonEnableFunction } from '@wealthfolio/addon-sdk';
import { DataAdapter } from './sdk/adapter';
import { App } from './ui/App';
import { forgetSelection } from './ui/shared/selection';

// The host owns the React root and mounts the route component without the addon
// context, so it is captured at enable time.
let adapter: DataAdapter | undefined;
let addonCtx: AddonContext | undefined;

const AddonRoute = () => (
  <QueryClientProvider client={addonCtx!.api.query.getClient() as QueryClient}>
    <App adapter={adapter!} />
  </QueryClientProvider>
);

// The AU Reports sidebar entry: the same app, opened on the reports.
const ReportsRoute = () => (
  <QueryClientProvider client={addonCtx!.api.query.getClient() as QueryClient}>
    <App adapter={adapter!} page="reports" />
  </QueryClientProvider>
);

const enable: AddonEnableFunction = (ctx) => {
  addonCtx = ctx;
  adapter = new DataAdapter(ctx);

  // Route ids must match contributes.routes[].id in manifest.json.
  ctx.router.add({
    id: 'au-investor-toolkit',
    path: '/addons/au-investor-toolkit/investor',
    component: AddonRoute,
  });
  ctx.router.add({
    id: 'au-investor-reports',
    path: '/addons/au-investor-toolkit/reports',
    component: ReportsRoute,
  });

  ctx.onDisable(() => {
    adapter = undefined;
    forgetSelection();
    addonCtx = undefined;
  });
};

export default enable;
