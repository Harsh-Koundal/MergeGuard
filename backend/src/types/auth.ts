export type Profile = {
  githubId: string;
  username: string;
  avatarUrl: string;
  profileUrl: string;
};

declare global {
  namespace Express {
    interface Locals {
      user: Profile;
      expiresAt: Date;
    }
  }
}
