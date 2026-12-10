import { AppPlugin } from '@grafana/data';
import { SiteBossConfig } from './pages/SiteBossConfig';
import { SiteBossPage } from './pages/SiteBossPage';
import type { SiteBossPluginSettings } from './types';

export const plugin = new AppPlugin<SiteBossPluginSettings>()
  .setRootPage(SiteBossPage)
  .addConfigPage({
    title: 'Configuration',
    icon: 'cog',
    id: 'configuration',
    body: SiteBossConfig
  });
