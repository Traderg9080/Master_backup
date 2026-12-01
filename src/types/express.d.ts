declare global {
  namespace Express {
    interface Request {
      user?: {
        sub: string;
        email: string;
        role: "USER";
      };
      admin?: {
        sub: string;
        email: string;
        role: "SUPER_ADMIN" | "ADMIN";
      };
    }
  }
}
export {};

