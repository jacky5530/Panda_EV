import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const jwt = new JwtService({ secret: 'test-secret' });
  const service = new AuthService(jwt);

  it('issues a verifiable JWT for the fake user', async () => {
    const { access_token } = await service.login('intern', 'intern123');
    await expect(jwt.verifyAsync(access_token)).resolves.toMatchObject({
      username: 'intern',
    });
  });

  it('rejects a wrong password with 401', async () => {
    await expect(service.login('intern', 'nope')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects an unknown user with 401', async () => {
    await expect(service.login('hacker', 'intern123')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
