import { SetMetadata } from '@nestjs/common';

export const ALLOW_WITHOUT_TWO_FACTOR = 'allowWithoutTwoFactor';

/** For what an owner or admin still needs while they haven't set up two-step sign-in: signing out, and setting it up. */
export const AllowWithoutTwoFactor = () => SetMetadata(ALLOW_WITHOUT_TWO_FACTOR, true);
