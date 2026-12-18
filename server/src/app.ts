import "./instrument";
import { dataService, logger } from "@/services";
import { createApp } from "./createApp";
import { checkStoredPermissions } from "./startup/checkStoredPermissions";

const app = createApp();

// Data service is a requirement for server to function
await dataService.ready;

// Removes permissions the code no longer defines from users and roles, and warns of any missing a dependency
await checkStoredPermissions();

app.listen(process.env.SERVER_PORT, () => {
    logger.info(`Server running on port ${process.env.SERVER_PORT}: ${process.env.SERVER_HOST}`);
    logger.info(`Environment configured as "${process.env.NODE_ENV}"`);
});
