import { Type } from '@sinclair/typebox';

export const UuidSchema = Type.String({ format: 'uuid' });
export const Strict = { additionalProperties: false };
export const DateSchema = Type.String({ format: 'date' });
export const DateTimeSchema = Type.String({ format: 'date-time' });
export const EmailSchema = Type.String({ format: 'email', maxLength: 320 });

/** An OpenID Connect ID token from the app's Google sign-in (ADR-0018). */
export const GoogleIdTokenSchema = Type.String({ minLength: 20, maxLength: 4096 });

/**
 * What the app's Apple sign-in returns (ADR-0035): Apple's identity token, and
 * the random value whose SHA-256 the app had Apple put in it.
 */
export const AppleIdentityTokenSchema = Type.String({ minLength: 20, maxLength: 4096 });
export const AppleNonceSchema = Type.String({ minLength: 32, maxLength: 128 });

/** Error envelope reused across new routes; mirrors the existing ErrorResponseSchema. */
export const ErrorSchema = Type.Object({ message: Type.String() }, { $id: 'Error' });
