import express from 'express';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const port = process.env.PORT || 3001;

const s3Client = new S3Client({
  region: process.env.AWS_REGION || 'us-east-2',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const bucket = process.env.S3_BUCKET_NAME;

app.get('/image/:key(*)', async (req, res) => {
  try {
    const key = req.params.key;
    
    console.log(`Obteniendo imagen: bucket=${bucket}, key=${key}`);
    
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    });
    
    const result = await s3Client.send(command);
    
    let contentType = result.ContentType;
    if (!contentType) {
      const ext = key.split('.').pop()?.toLowerCase();
      const contentTypes = {
        'png': 'image/png',
        'jpg': 'image/jpeg',
        'jpeg': 'image/jpeg',
        'gif': 'image/gif',
        'webp': 'image/webp',
        'svg': 'image/svg+xml'
      };
      contentType = contentTypes[ext] || 'application/octet-stream';
    }
    res.setHeader('Content-Type', contentType);
    
    const chunks = [];
    for await (const chunk of result.Body) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    
    console.log(`✓ Imagen obtenida: ${buffer.length} bytes, Content-Type: ${contentType}`);
    
    res.send(buffer);
    
  } catch (error) {
    console.error('✗ Error obteniendo imagen:', error.message);
    console.error('Error code:', error.Code || error.name);
    console.error('HTTP Status:', error.$metadata?.httpStatusCode);
    
    res.status(error.$metadata?.httpStatusCode || 500).json({
      error: 'Error obteniendo imagen',
      message: error.message,
      code: error.Code || error.name
    });
  }
});

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
  console.log(`Bucket: ${bucket}`);
  console.log(`Region: ${process.env.AWS_REGION || 'us-east-2'}`);
  console.log(`\nUso: http://localhost:${port}/image/ruta/a/imagen.jpg`);
});

export default app;
