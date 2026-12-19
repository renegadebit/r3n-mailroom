import { safeStorage } from 'electron'
import type { SecretCipher } from './services/credentialService'

/** Electron's safeStorage. Usable only after the app is ready. */
export const osCipher: SecretCipher = {
  async isAvailable() {
    // Without a keyring, Chromium on Linux falls back to a fixed key, which is not encryption.
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false
    return safeStorage.isAsyncEncryptionAvailable()
  },
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  decrypt: async (secret) => (await safeStorage.decryptStringAsync(secret)).result
}
