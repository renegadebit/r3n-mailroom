import { AppError } from '../errors'
import type { AccountRepository } from '../repositories/accountRepository'

/** Encryption tied to the operating system user: DPAPI on Windows, Keychain on macOS, Secret Service on Linux. */
export interface SecretCipher {
  isAvailable(): Promise<boolean>
  encrypt(plain: string): Promise<Buffer>
  decrypt(secret: Buffer): Promise<string>
}

/** The only place passwords are encrypted and decrypted. Nothing here logs or puts a password in an error. */
export function createCredentialService(accounts: AccountRepository, cipher: SecretCipher) {
  return {
    async encrypt(password: string): Promise<Buffer> {
      if (!(await cipher.isAvailable())) {
        throw new AppError('CONFLICT', 'This computer has no secure credential storage available, so the password was not saved.')
      }
      return cipher.encrypt(password)
    },
    async read(accountId: number): Promise<string> {
      const secret = accounts.getSecret(accountId)
      if (!secret) throw new AppError('CONFLICT', 'No password is stored for this account. Edit the account and enter it.')
      try {
        return await cipher.decrypt(secret)
      } catch {
        // Typically the database was copied from another computer or Windows user.
        throw new AppError('CONFLICT', 'The stored password could not be decrypted on this computer. Edit the account and enter it again.')
      }
    }
  }
}
export type CredentialService = ReturnType<typeof createCredentialService>
