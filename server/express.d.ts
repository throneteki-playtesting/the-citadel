declare namespace Express {
    interface Request {
        /** The body exactly as it arrived, before parsing - what a webhook signature is made over */
        rawBody?: Buffer;
    }
}
