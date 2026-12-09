-- New users default to USER. Existing users keep their current role.
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'USER';
