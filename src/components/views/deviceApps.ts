// The apps on the connected phone, read once per phone and shared by the icon views.
import { useEffect } from 'react';
import { create } from 'zustand';
import { api, errorMessage } from '../../lib/api';
import type { DeviceApp } from '../../lib/types';
import { useStore } from '../../state/store';

interface AppsState {
  serial: string | null;
  apps: DeviceApp[];
  loading: boolean;
  error: string | null;
}
const useApps = create<AppsState>(() => ({ serial: null, apps: [], loading: false, error: null }));
const NONE: DeviceApp[] = [];

async function loadApps(serial: string) {
  useApps.setState({ loading: true, error: null, serial });
  try {
    const apps = await api.adbListApps(serial);
    useApps.setState({ apps, loading: false });
  } catch (e) {
    useApps.setState({ apps: NONE, loading: false, error: errorMessage(e) });
  }
}

export function useDeviceApps() {
  const serial = useStore((s) => s.selectedSerial);
  const ready = useStore((s) => !!s.adb?.devices.some((d) => d.serial === s.selectedSerial && d.state === 'device'));
  const { apps, loading, error, serial: loadedFor } = useApps();
  useEffect(() => {
    if (ready && serial && loadedFor !== serial && !useApps.getState().loading) void loadApps(serial);
  }, [ready, serial, loadedFor, loading]);
  const current = loadedFor === serial;
  return {
    ready: ready && !!serial,
    apps: current ? apps : NONE,
    // Not started yet counts as loading: the effect above is about to.
    loading: loading || (ready && !current),
    error: current ? error : null,
    reload: () => void (serial && loadApps(serial)),
  };
}
