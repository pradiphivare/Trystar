import React, { useState } from 'react';
import type { AppPluginMeta, PluginConfigPageProps, SelectableValue } from '@grafana/data';
import { getBackendSrv, getDataSourceSrv } from '@grafana/runtime';
import { Alert, Button, Field, Select, Switch } from '@grafana/ui';
import { lastValueFrom } from 'rxjs';
import { POSTGRES_DATASOURCE_TYPE } from '../query';
import type { SiteBossPluginSettings } from '../types';

type Props = PluginConfigPageProps<AppPluginMeta<SiteBossPluginSettings>>;

export function SiteBossConfig({ plugin }: Props) {
  const [datasourceUid, setDatasourceUid] = useState(plugin.meta.jsonData?.datasourceUid ?? '');
  const [enableDashboardLoader, setEnableDashboardLoader] = useState(plugin.meta.jsonData?.enableDashboardLoader !== false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const datasourceOptions: Array<SelectableValue<string>> = getDataSourceSrv()
    .getList({ type: POSTGRES_DATASOURCE_TYPE })
    .map(datasource => ({ label: datasource.name, value: datasource.uid }));
  const selectedDatasource = datasourceOptions.find(option => option.value === datasourceUid) ?? null;

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await lastValueFrom(getBackendSrv().fetch({
        url: `/api/plugins/${plugin.meta.id}/settings`,
        method: 'POST',
        data: {
          enabled: plugin.meta.enabled,
          pinned: plugin.meta.pinned,
          jsonData: { ...plugin.meta.jsonData, datasourceUid, enableDashboardLoader }
        }
      }));
      window.location.reload();
    } catch (saveError) {
      setError(`Could not save the datasource setting: ${String(saveError)}`);
      setSaving(false);
    }
  };

  return <form onSubmit={onSubmit}>
    <h2>SiteBoss datasource</h2>
    <p>Select the PostgreSQL datasource used to load site groups, sites, and sensor readings.</p>
    {datasourceOptions.length === 0 && <Alert title="No PostgreSQL datasources found" severity="warning">
      Add and configure a PostgreSQL datasource in Grafana, then return here to select it.
    </Alert>}
    {error && <Alert title="Configuration error" severity="error">{error}</Alert>}
    <Field label="PostgreSQL datasource" description="The datasource UID is saved in this app's plugin settings.">
      <Select
        inputId="siteboss-datasource"
        options={datasourceOptions}
        value={selectedDatasource}
        onChange={option => setDatasourceUid(option?.value ?? '')}
        placeholder="Select a PostgreSQL datasource"
        isClearable
      />
    </Field>
    <h2>Dashboard loader</h2>
    <p>Show a separate folder and dashboard selector inside the Dynamic Dashboard page.</p>
    <Field label="Enable dashboard loader" description="Turn this feature on or off for the app page.">
      <Switch
        id="siteboss-dashboard-loader"
        value={enableDashboardLoader}
        onChange={event => setEnableDashboardLoader(event.currentTarget.checked)}
      />
    </Field>
    <Button type="submit" disabled={saving}>
      {saving ? 'Saving…' : 'Save datasource'}
    </Button>
  </form>;
}
