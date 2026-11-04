import path from 'path';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yamljs';
import { Express } from 'express';

export function setupSwagger(app: Express): void {
  const swaggerDocument = YAML.load(path.join(__dirname, 'openapi.yaml'));

  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(swaggerDocument, {
      customSiteTitle: 'Autofik SSO API Docs',
    }),
  );

  app.get('/api-docs.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(swaggerDocument);
  });

  console.log('Swagger docs available at /api-docs');
}
