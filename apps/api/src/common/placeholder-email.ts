/** A child's card has no email, but every account row needs one. ".invalid" can never be delivered to. */
export const childPlaceholderEmail = (id: string) => `child-${id}@family.invalid`;

/** The address if it is a real one: made-up ones are never shown to anyone. */
export const realEmail = (email: string | null | undefined): string | null =>
  email && !email.toLowerCase().endsWith('.invalid') ? email : null;
