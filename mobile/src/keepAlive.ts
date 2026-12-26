import { Capacitor, registerPlugin } from '@capacitor/core';

interface SyncKeepAliveNative {
  start(opts: { title: string; text: string }): Promise<void>;
  update(opts: { title: string; text: string }): Promise<void>;
  stop(): Promise<void>;
}

const SyncKeepAlive = registerPlugin<SyncKeepAliveNative>('SyncKeepAlive');

export async function startSyncKeepAlive(title: string, text: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SyncKeepAlive.start({ title, text });
  } catch {
    // 通知権限拒否等で失敗しても同期本体は継続する
  }
}

export async function updateSyncKeepAlive(title: string, text: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SyncKeepAlive.update({ title, text });
  } catch {
    // ignore
  }
}

export async function stopSyncKeepAlive(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SyncKeepAlive.stop();
  } catch {
    // ignore
  }
}
