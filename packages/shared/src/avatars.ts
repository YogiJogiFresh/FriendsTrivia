export const avatars = {
  A1: 'Headphone retriever', A2: 'Corgi', A3: 'Sleepy pug', A4: 'Shiba',
  A5: 'Samoyed', A6: 'Dachshund', A7: 'Dalmatian', A8: 'Husky',
  B1: 'Pink poodle', B2: 'Bulldog', B3: 'Spaniel', B4: 'Doberman',
  B5: 'Chihuahua', B6: 'Westie', B7: 'Scout beagle', B8: 'Aussie',
  C1: 'Boxer', C2: 'Schnauzer', C3: 'Tennis lab', C4: 'Collie',
  C5: 'Pomeranian', C6: 'Bull terrier', C7: 'Basset', C8: 'Doodle',
  D1: 'Pirate', D2: 'Wizard', D3: 'Baseball lab', D4: 'Royal corgi',
  D5: 'Astro pup', D6: 'Ski husky', D7: 'Beret poodle', D8: 'Party pug',
  E1: 'Shepherd', E2: 'Bookworm', E3: 'Frenchie', E4: 'Chow',
  E5: 'Sunflower pup', E6: 'Maltese', E7: 'Rottweiler', E8: 'Frog hood pup',
  F1: 'Black Shiba', F2: 'Bernese', F3: 'Greyhound', F4: 'Bedlington', F5: 'Saluki',
  G1: 'Cattle dog', G2: 'Papillon', G3: 'Sailor', G4: 'Sheepdog', G5: 'Setter',
  H1: 'Strawberry', H2: 'Cat hood', H3: 'Chef', H4: 'Bow tie boxer', H5: 'Punk terrier',
  I1: 'Raincoat', I2: 'Heart shades', I3: 'Bee', I4: 'Sprout', I5: 'Maple Akita',
}

export type AvatarId = keyof typeof avatars

export const reactions = ['Smiling', 'Sad', 'Mad', 'Confused'] as const
export type Reaction = typeof reactions[number]
export const reactionCooldownMs = 2000
export const reactionLifetimeMs = 1000

export function reactionPhase(phase: string): boolean {
  return ['ACCEPTING_ANSWERS', 'FINAL_QUESTION', 'ANSWERS_CLOSED', 'REVEAL'].includes(phase)
}

export function isAvatarId(value: unknown): value is AvatarId {
  return typeof value === 'string' && Object.hasOwn(avatars, value)
}
