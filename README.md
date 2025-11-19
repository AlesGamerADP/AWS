# S3 Image Server

Servidor simple para obtener y mostrar imágenes desde Amazon S3.

## Requisitos

- Node.js (v14 o superior)
- npm
- Cuenta de AWS con permisos de S3
- Bucket de S3 configurado

## Instalación

1. Instalar dependencias:
```bash
npm install
```

2. Crear archivo `.env` en la raíz del proyecto:
```
AWS_ACCESS_KEY_ID=tu_access_key_id
AWS_SECRET_ACCESS_KEY=tu_secret_access_key
AWS_REGION=us-east-2
S3_BUCKET_NAME=nombre-del-bucket
```

## Uso

1. Iniciar el servidor:
```bash
npm start
```

2. Acceder a una imagen:
```
http://localhost:3001/image/ruta/a/imagen.jpg
```

Ejemplo: Si la URI de S3 es `s3://app0129/aws-servicios.png`, la URL será:
```
http://localhost:3001/image/aws-servicios.png
```

## Endpoints

- `GET /image/:key` - Obtiene y muestra la imagen desde S3. El parámetro `key` es la ruta completa del archivo en S3.
