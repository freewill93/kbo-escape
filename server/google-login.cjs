'use strict';
const { OAuth2Client, CodeChallengeMethod } = require('google-auth-library');

function createGoogleLogin({ clientId, clientSecret, origin }) {
  if (!clientId || !clientSecret) return null;
  const redirectUri = new URL('/account/google/callback', origin).href;
  const client = new OAuth2Client({ clientId, clientSecret, redirectUri });
  return {
    async start({ state, nonce, roster = false }) {
      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
      const url = new URL(client.generateAuthUrl({ scope: roster ? ['openid', 'email'] : ['openid'], state, code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256, access_type: 'online' }));
      url.searchParams.set('nonce', nonce);
      return { url: url.href, verifier: codeVerifier };
    },
    async complete({ code, verifier, nonce }) {
      const { tokens } = await client.getToken({ code, codeVerifier: verifier, redirect_uri: redirectUri });
      if (!tokens.id_token) throw new Error('Missing Google ID token');
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const claims = ticket.getPayload();
      if (!claims || claims.nonce !== nonce || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) {
        throw new Error('Invalid Google login claims');
      }
      return { sub: claims.sub, verifiedEmail: claims.email_verified === true && typeof claims.email === 'string' ? claims.email : undefined };
    },
  };
}
module.exports = { createGoogleLogin };
