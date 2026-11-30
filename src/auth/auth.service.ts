import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { timingSafeEqual } from 'crypto';

/** FAKE user for practice only. Never put real credentials in code. */
const FAKE_USER = {
  id: 'fake-user-1',
  username: 'intern',
  password: 'intern123',
};

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

@Injectable()
export class AuthService {
  constructor(private readonly jwt: JwtService) {}

  async login(username: string, password: string) {
    const ok =
      safeEqual(username, FAKE_USER.username) &&
      safeEqual(password, FAKE_USER.password);
    if (!ok) throw new UnauthorizedException('Invalid username or password');

    const access_token = await this.jwt.signAsync({
      sub: FAKE_USER.id,
      username: FAKE_USER.username,
    });
    return { access_token };
  }
}
