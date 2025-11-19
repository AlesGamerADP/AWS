import { S3Client, PutObjectCommand, GetObjectCommand, GetBucketPolicyCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { KMSClient, GenerateDataKeyCommand, ListKeysCommand, DescribeKeyCommand } from '@aws-sdk/client-kms';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import dotenv from 'dotenv';
import fs from 'fs';
import crypto from 'crypto';

dotenv.config();

// Initialize AWS clients
const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const kmsClient = new KMSClient({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const stsClient = new STSClient({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

class S3KMSHelper {
  constructor() {
    this.bucketName = process.env.S3_BUCKET_NAME;
    this.kmsKeyId = process.env.KMS_KEY_ID;
    this.sseMode = process.env.SSE_MODE || 'KMS';
    
    // Verificar identidad y configuración al inicializar (sin bloquear)
    this.verifyIdentityAndConfig().catch(err => {
      console.error('Error en verificación inicial:', err.message);
    });
  }

  /**
   * Verificar identidad del usuario y configuración
   */
  async verifyIdentityAndConfig() {
    console.log('=== S3KMSHelper Configuration ===');
    console.log('AWS_REGION:', process.env.AWS_REGION || 'NOT SET');
    console.log('S3_BUCKET_NAME:', this.bucketName || 'NOT SET');
    console.log('KMS_KEY_ID:', this.kmsKeyId ? `${this.kmsKeyId.substring(0, 20)}...` : 'NOT SET');
    console.log('KMS_KEY_ID length:', this.kmsKeyId ? this.kmsKeyId.length : 0);
    console.log('KMS_KEY_ID format:', this.kmsKeyId ? (this.kmsKeyId.startsWith('arn:') ? 'ARN' : this.kmsKeyId.startsWith('alias/') ? 'ALIAS' : 'KEY_ID') : 'N/A');
    console.log('SSE_MODE:', this.sseMode);
    console.log('AWS_ACCESS_KEY_ID:', process.env.AWS_ACCESS_KEY_ID ? `${process.env.AWS_ACCESS_KEY_ID.substring(0, 8)}...` : 'NOT SET');
    console.log('AWS_SECRET_ACCESS_KEY:', process.env.AWS_SECRET_ACCESS_KEY ? '***SET***' : 'NOT SET');
    
    // Verificar identidad del usuario
    try {
      console.log('\n=== Verificando Identidad del Usuario ===');
      const identityCommand = new GetCallerIdentityCommand({});
      const identity = await stsClient.send(identityCommand);
      console.log('✓ Usuario autenticado:');
      console.log('  - User ARN:', identity.Arn);
      console.log('  - User ID:', identity.UserId);
      console.log('  - Account:', identity.Account);
      
      // Extraer información del usuario
      if (identity.Arn) {
        const arnParts = identity.Arn.split(':');
        if (arnParts[5] && arnParts[5].includes('/')) {
          const userParts = arnParts[5].split('/');
          console.log('  - Usuario IAM:', userParts[1] || 'N/A');
          if (userParts.length > 2) {
            console.log('  - Path:', userParts.slice(0, -1).join('/'));
          }
        }
      }
    } catch (error) {
      console.error('✗ Error verificando identidad:', error.message);
    }

    // Verificar acceso al bucket
    try {
      console.log('\n=== Verificando Acceso al Bucket ===');
      const headCommand = new HeadBucketCommand({ Bucket: this.bucketName });
      await s3Client.send(headCommand);
      console.log('✓ Bucket existe y es accesible:', this.bucketName);
      
      // Intentar obtener política del bucket
      try {
        const policyCommand = new GetBucketPolicyCommand({ Bucket: this.bucketName });
        const policyResponse = await s3Client.send(policyCommand);
        if (policyResponse.Policy) {
          const policy = JSON.parse(policyResponse.Policy);
          console.log('⚠ Política de bucket encontrada:');
          console.log('  - Statements:', policy.Statement?.length || 0);
          policy.Statement?.forEach((stmt, idx) => {
            console.log(`  - Statement ${idx + 1}:`, {
              Effect: stmt.Effect,
              Principal: typeof stmt.Principal === 'string' ? stmt.Principal : JSON.stringify(stmt.Principal),
              Action: Array.isArray(stmt.Action) ? stmt.Action.join(', ') : stmt.Action,
              Resource: Array.isArray(stmt.Resource) ? stmt.Resource.join(', ') : stmt.Resource,
            });
          });
        }
      } catch (policyError) {
        if (policyError.name === 'NoSuchBucketPolicy') {
          console.log('ℹ No hay política de bucket configurada (esto es normal)');
        } else {
          console.log('⚠ No se pudo leer la política del bucket:', policyError.message);
        }
      }
    } catch (error) {
      console.error('✗ Error verificando bucket:', error.message);
      console.error('  - Código:', error.Code || error.name);
      console.error('  - HTTP Status:', error.$metadata?.httpStatusCode);
    }

    // Verificar claves KMS disponibles
    if (this.kmsKeyId) {
      try {
        console.log('\n=== Verificando Claves KMS Disponibles ===');
        const listKeysCommand = new ListKeysCommand({});
        const keysResponse = await kmsClient.send(listKeysCommand);
        
        if (keysResponse.Keys && keysResponse.Keys.length > 0) {
          console.log(`✓ Se encontraron ${keysResponse.Keys.length} clave(s) KMS:`);
          for (const key of keysResponse.Keys.slice(0, 5)) { // Mostrar máximo 5
            try {
              const describeCommand = new DescribeKeyCommand({ KeyId: key.KeyId });
              const keyDetails = await kmsClient.send(describeCommand);
              const keyMetadata = keyDetails.KeyMetadata;
              console.log(`  - Key ID: ${keyMetadata.KeyId}`);
              console.log(`    ARN: ${keyMetadata.Arn}`);
              console.log(`    Alias: ${keyMetadata.Aliases?.[0]?.AliasName || 'N/A'}`);
              console.log(`    Estado: ${keyMetadata.KeyState}`);
              console.log(`    Es la clave configurada?: ${keyMetadata.KeyId === this.kmsKeyId || keyMetadata.Arn === this.kmsKeyId || keyMetadata.Aliases?.some(a => a.AliasName === this.kmsKeyId) ? '✓ SÍ' : '✗ NO'}`);
              console.log('');
            } catch (descError) {
              console.log(`  - Key ID: ${key.KeyId} (no se pudo obtener detalles)`);
            }
          }
          
          // Verificar si la clave configurada existe
          const keyExists = keysResponse.Keys.some(k => 
            k.KeyId === this.kmsKeyId || 
            k.KeyId.includes(this.kmsKeyId) ||
            this.kmsKeyId.includes(k.KeyId)
          );
          
          if (!keyExists) {
            console.log('⚠ ADVERTENCIA: El KMS_KEY_ID configurado no coincide con ninguna clave encontrada');
            console.log('  Formato esperado:');
            console.log('    - ARN completo: arn:aws:kms:region:account:key/key-id');
            console.log('    - Alias: alias/mi-clave');
            console.log('    - Key ID UUID: 12345678-1234-1234-1234-123456789012');
          }
        } else {
          console.log('⚠ No se encontraron claves KMS en esta región');
        }
      } catch (kmsError) {
        console.error('✗ Error listando claves KMS:', kmsError.message);
        console.error('  - Código:', kmsError.Code || kmsError.name);
        console.error('  - HTTP Status:', kmsError.$metadata?.httpStatusCode);
      }
    }
    
    console.log('==================================\n');
  }

  /**
   * Generate a data key from KMS
   * @returns {Promise<{key: Buffer, encryptedKey: Buffer}>}
   */
  async generateDataKey() {
    const params = {
      KeyId: this.kmsKeyId,
      KeySpec: 'AES_256', // For symmetric encryption
    };

    console.log('=== KMS GenerateDataKey Request ===');
    console.log('KeyId:', this.kmsKeyId);
    console.log('KeyId type:', typeof this.kmsKeyId);
    console.log('KeyId length:', this.kmsKeyId ? this.kmsKeyId.length : 0);
    console.log('KeySpec:', params.KeySpec);
    console.log('KMS Region:', process.env.AWS_REGION);
    console.log('===================================');

    try {
      const { CiphertextBlob, Plaintext } = await kmsClient.send(
        new GenerateDataKeyCommand(params)
      );
      console.log('✓ KMS Data Key generated successfully');
      console.log('  - CiphertextBlob length:', CiphertextBlob ? CiphertextBlob.length : 0);
      console.log('  - Plaintext length:', Plaintext ? Plaintext.length : 0);
      return {
        key: Buffer.from(Plaintext),
        encryptedKey: Buffer.from(CiphertextBlob),
      };
    } catch (error) {
      console.error('✗ Error generating data key:', error);
      console.error('Error name:', error.name);
      console.error('Error message:', error.message);
      console.error('Error code:', error.Code || error.__type);
      console.error('HTTP Status:', error.$metadata?.httpStatusCode);
      console.error('Request ID:', error.$metadata?.requestId);
      if (error.$metadata) {
        console.error('Full metadata:', JSON.stringify(error.$metadata, null, 2));
      }
      throw error;
    }
  }

  /**
   * Encrypt file data
   * @param {Buffer} data - File data to encrypt
   * @param {Buffer} key - Encryption key
   * @returns {Buffer} - Encrypted data
   */
  encryptData(data, key) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', key.slice(0, 32), iv);
    const encrypted = Buffer.concat([iv, cipher.update(data), cipher.final()]);
    return encrypted;
  }

  /**
   * Upload file to S3 with KMS encryption
   * @param {string} filePath - Path to the file to upload
   * @param {string} key - S3 object key
   * @returns {Promise<Object>} - Upload result
   */
  async uploadFile(filePath, key) {
    console.log('=== S3 Upload File Request ===');
    console.log('File path:', filePath);
    console.log('S3 Key:', key);
    console.log('Bucket:', this.bucketName);
    console.log('SSE Mode:', this.sseMode);
    
    try {
      const fileData = fs.readFileSync(filePath);
      console.log('File size:', fileData.length, 'bytes');
      console.log('File exists:', fs.existsSync(filePath));

      if (this.sseMode === 'S3') {
        console.log('Using SSE-S3 mode');
        const params = {
          Bucket: this.bucketName,
          Key: key,
          Body: fileData,
        };
        console.log('S3 PutObject params:', {
          Bucket: params.Bucket,
          Key: params.Key,
          BodyLength: params.Body.length,
        });
        const command = new PutObjectCommand(params);
        const result = await s3Client.send(command);
        console.log('✓ File uploaded with SSE-S3');
        console.log('  - ETag:', result.ETag);
        console.log('  - VersionId:', result.VersionId);
        return {
          ...result,
          Key: key,
          Bucket: this.bucketName,
          ServerSideEncryption: 'AES256'
        };
      }

      // KMS path
      try {
        console.log('Attempting KMS encryption path...');
        const { key: dataKey, encryptedKey } = await this.generateDataKey();
        const encryptedData = this.encryptData(fileData, dataKey);
        console.log('Data encrypted locally');
        console.log('  - Original size:', fileData.length);
        console.log('  - Encrypted size:', encryptedData.length);

        const params = {
          Bucket: this.bucketName,
          Key: key,
          Body: encryptedData,
          Metadata: {
            'x-amz-meta-encrypted-key': encryptedKey.toString('base64'),
            'x-amz-meta-kms-key-id': this.kmsKeyId,
            'x-amz-meta-encryption-method': 'KMS-AES-256',
          },
          ServerSideEncryption: 'aws:kms',
          SSEKMSKeyId: this.kmsKeyId,
        };

        console.log('S3 PutObject params (KMS):', {
          Bucket: params.Bucket,
          Key: params.Key,
          BodyLength: params.Body.length,
          ServerSideEncryption: params.ServerSideEncryption,
          SSEKMSKeyId: params.SSEKMSKeyId,
          MetadataKeys: Object.keys(params.Metadata),
        });

        const command = new PutObjectCommand(params);
        const result = await s3Client.send(command);
        console.log('✓ File uploaded with KMS encryption');
        console.log('  - ETag:', result.ETag);
        console.log('  - VersionId:', result.VersionId);
        return {
          ...result,
          Key: key,
          Bucket: this.bucketName,
          KMSKeyId: this.kmsKeyId,
          ServerSideEncryption: 'aws:kms'
        };
      } catch (kmsError) {
        console.error('✗ KMS error, falling back to SSE-S3');
        console.error('KMS Error details:', {
          name: kmsError.name,
          message: kmsError.message,
          code: kmsError.Code || kmsError.__type,
          httpStatusCode: kmsError.$metadata?.httpStatusCode,
          requestId: kmsError.$metadata?.requestId,
        });
        
        console.log('Attempting fallback to SSE-S3...');
        const params = {
          Bucket: this.bucketName,
          Key: key,
          Body: fileData,
        };
        console.log('S3 PutObject params (fallback):', {
          Bucket: params.Bucket,
          Key: params.Key,
          BodyLength: params.Body.length,
        });
        const command = new PutObjectCommand(params);
        const result = await s3Client.send(command);
        console.log('✓ File uploaded with SSE-S3 (fallback)');
        console.log('  - ETag:', result.ETag);
        return {
          ...result,
          Key: key,
          Bucket: this.bucketName,
          ServerSideEncryption: 'AES256'
        };
      }
    } catch (error) {
      console.error('✗ Error uploading file:', error);
      console.error('Error name:', error.name);
      console.error('Error message:', error.message);
      console.error('Error code:', error.Code || error.__type);
      console.error('HTTP Status:', error.$metadata?.httpStatusCode);
      console.error('Request ID:', error.$metadata?.requestId);
      console.error('Extended Request ID:', error.$metadata?.extendedRequestId);
      
      // Diagnóstico adicional para AccessDenied
      if (error.name === 'AccessDenied' || error.Code === 'AccessDenied') {
        console.error('\n=== Diagnóstico de AccessDenied ===');
        console.error('Este error puede deberse a:');
        console.error('1. Política de bucket que bloquea el acceso');
        console.error('2. Política IAM que no incluye el permiso necesario');
        console.error('3. Condiciones en políticas que bloquean la acción');
        console.error('4. Permisos de KMS requeridos para SSE-KMS');
        
        // Intentar obtener información del usuario actual
        try {
          const identityCommand = new GetCallerIdentityCommand({});
          const identity = await stsClient.send(identityCommand);
          console.error('\nUsuario que intenta acceder:');
          console.error('  - ARN:', identity.Arn);
          console.error('  - Account:', identity.Account);
          
          // Verificar si hay política de bucket
          try {
            const policyCommand = new GetBucketPolicyCommand({ Bucket: this.bucketName });
            const policyResponse = await s3Client.send(policyCommand);
            if (policyResponse.Policy) {
              const policy = JSON.parse(policyResponse.Policy);
              console.error('\nPolítica de bucket encontrada:');
              const userMatches = policy.Statement?.filter(stmt => {
                const principal = stmt.Principal;
                if (typeof principal === 'string') {
                  return principal === '*' || principal === identity.Arn;
                }
                if (principal?.AWS) {
                  const awsPrincipals = Array.isArray(principal.AWS) ? principal.AWS : [principal.AWS];
                  return awsPrincipals.some(p => p === '*' || p === identity.Arn || p.includes(identity.Account));
                }
                return false;
              });
              
              if (userMatches && userMatches.length > 0) {
                console.error('  ✓ Hay statements que aplican a este usuario:');
                userMatches.forEach((stmt, idx) => {
                  console.error(`    Statement ${idx + 1}:`, {
                    Effect: stmt.Effect,
                    Action: Array.isArray(stmt.Action) ? stmt.Action.join(', ') : stmt.Action,
                    Resource: Array.isArray(stmt.Resource) ? stmt.Resource.join(', ') : stmt.Resource,
                    Condition: stmt.Condition ? 'Sí (puede estar bloqueando)' : 'No'
                  });
                });
              } else {
                console.error('  ✗ No hay statements en la política de bucket que apliquen a este usuario');
                console.error('  Esto significa que la política de bucket puede estar bloqueando el acceso');
              }
            }
          } catch (policyError) {
            if (policyError.name !== 'NoSuchBucketPolicy') {
              console.error('  ⚠ No se pudo leer la política de bucket:', policyError.message);
            }
          }
        } catch (identityError) {
          console.error('  ⚠ No se pudo verificar la identidad:', identityError.message);
        }
        
        console.error('\nRecomendaciones:');
        console.error('1. Verificar que el usuario tenga el permiso s3:PutObject en sus políticas IAM');
        console.error('2. Verificar que no haya una política de bucket que bloquee el acceso');
        console.error('3. Verificar que el bucket no tenga bloqueo público que afecte las operaciones');
        console.error('4. Si usa SSE-KMS, verificar permisos de KMS (kms:GenerateDataKey, kms:Encrypt)');
        console.error('=====================================\n');
      }
      
      if (error.$metadata) {
        console.error('Full metadata:', JSON.stringify(error.$metadata, null, 2));
      }
      console.error('Full error stack:', error.stack);
      throw error;
    }
  }

  /**
   * Generate a pre-signed URL for secure file access
   * @param {string} key - S3 object key
   * @param {number} expiresIn - Expiration time in seconds (default: 3600)
   * @returns {Promise<string>} - Pre-signed URL
   */
  async generatePresignedUrl(key, expiresIn = 3600) {
    console.log('=== Generate Pre-signed URL ===');
    console.log('Key:', key);
    console.log('Bucket:', this.bucketName);
    console.log('Expires in:', expiresIn, 'seconds');
    
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: key,
    });

    try {
      const url = await getSignedUrl(s3Client, command, { 
        expiresIn,
      });
      console.log('✓ Pre-signed URL generated successfully');
      return url;
    } catch (error) {
      console.error('✗ Error generating pre-signed URL:', error);
      console.error('Error name:', error.name);
      console.error('Error message:', error.message);
      console.error('Error code:', error.Code || error.__type);
      console.error('HTTP Status:', error.$metadata?.httpStatusCode);
      throw error;
    }
  }
}

export default S3KMSHelper;
