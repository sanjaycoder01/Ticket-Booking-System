const authorize = require('../src/middleware/authorize');

describe('authorize middleware', () => {
  it('returns 401 when req.user is missing', () => {
    const req = {};
    const res = {};
    const next = jest.fn();

    authorize('ADMIN')(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].statusCode).toBe(401);
  });

  it('returns 403 when user role is not allowed', () => {
    const req = { user: { id: 'u1', role: 'CUSTOMER' } };
    const res = {};
    const next = jest.fn();

    authorize('ADMIN')(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].statusCode).toBe(403);
  });

  it('calls next with no error when user role is allowed', () => {
    const req = { user: { id: 'u1', role: 'ADMIN' } };
    const res = {};
    const next = jest.fn();

    authorize('ADMIN', 'CUSTOMER')(req, res, next);

    expect(next).toHaveBeenCalledWith();
  });
});
