// Loaded only in the host-runtime test child. No request leaves this process.
globalThis.fetch = async (url, options) => {
  if (url !== 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/auth/v1/user' ||
      options?.method !== 'GET' ||
      new Headers(options.headers).get('authorization') !== `Bearer ${process.env.TEST_AUTH_TOKEN}`) {
    return new Response(null, { status: 401 });
  }
  return Response.json({ id: process.env.TEST_AUTH_USER, is_anonymous: false });
};
