import { expect, test } from 'vitest';
import { ReadError } from '../errors.ts';
import { systemCause, withCause } from './files.ts';

const error = { type: 'error', id: 3, message: "File 2 can't be opened", kind: 'unreadable', page: 2 } as const;

test('only a string code, a number errno and a string syscall come out of a system error', () => {
  const hostile = Object.assign(new Error("ENOENT: no such file or directory, open '/private/score.pdf'"), {
    code: 'ENOENT',
    errno: -2,
    syscall: 'open',
    path: '/private/score.pdf',
    dest: '/private/other.pdf',
    cause: new Error('/private/inner.pdf'),
    extra: { path: '/private/extra.pdf' },
  });
  expect(systemCause(hostile)).toEqual({ code: 'ENOENT', errno: -2, syscall: 'open' });
  expect(JSON.stringify(systemCause(hostile))).not.toContain('private');
  // A number as the code is not a code of the system; the rest is dropped when it is not of the right type.
  expect(systemCause({ code: 13, errno: -13, syscall: 'open' })).toBeUndefined();
  expect(systemCause({ code: 'EACCES', errno: '-13', syscall: { path: '/private/a.pdf' } })).toEqual({
    code: 'EACCES',
  });
  expect(systemCause(undefined)).toBeUndefined();
  expect(systemCause('ENOENT')).toBeUndefined();
});

test('the error message from the thread gets the cause of a ReadError, without the path', () => {
  const system = Object.assign(new Error("EISDIR: illegal operation on a directory, read '/private/folder'"), {
    code: 'EISDIR',
    errno: -21,
    syscall: 'read',
    path: '/private/folder',
  });
  const posted = withCause(error, new ReadError('unreadable', "File 2 can't be opened", 2, { cause: system }));
  expect(posted).toEqual({ ...error, cause: { code: 'EISDIR', errno: -21, syscall: 'read' } });
  expect(JSON.stringify(posted)).not.toContain('private');
});

test('the error message is left as it is without a cause from the system, and other messages always', () => {
  expect(withCause(error, new ReadError('unreadable', 'File 2 is not a PDF, PNG, JPEG or WebP', 2))).toEqual(error);
  expect(withCause(error, new Error('other'))).toEqual(error);
  expect(withCause(error, undefined)).toEqual(error);
  // Only a ReadError carries a cause across: another error with a code is reported by the message alone.
  expect(withCause(error, Object.assign(new Error('x'), { code: 'ENOENT' }))).toEqual(error);
  const loaded = { type: 'loaded', name: 'encoder' } as const;
  const failed = new ReadError('unreadable', 'x', 1, { cause: { code: 'ENOENT' } });
  expect(withCause(loaded, failed)).toEqual(loaded);
});
