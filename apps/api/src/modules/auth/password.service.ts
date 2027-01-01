import { Inject, Injectable } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { AppConfig } from '../../config/app-config.js';

@Injectable()
export class PasswordService {
  /** Compared against when no account matches, so a missing account takes as long as a wrong password. */
  private readonly decoyHash: string;

  constructor(@Inject(AppConfig) private readonly config: AppConfig) {
    this.decoyHash = bcrypt.hashSync('decoy-password-never-matches', this.config.bcryptCost);
  }

  hash(password: string): Promise<string> {
    return bcrypt.hash(password, this.config.bcryptCost);
  }

  /** True only when `hash` exists and matches. Always performs one bcrypt comparison. */
  async verify(password: string, hash: string | null | undefined): Promise<boolean> {
    const matches = await bcrypt.compare(password, hash ?? this.decoyHash);
    return Boolean(hash) && matches;
  }
}
