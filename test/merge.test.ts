import assert from 'assert'
import * as testIamTemplatesDefinition from './openapi-iam-gateway-response-templates.json'
import * as testIamDefinition from './openapi-iam-no-security-schema.json'
import * as testIamSecDefinition from './openapi-iam-security-schema.json'
import * as testKmsDefinition from './openapi-kms.json'
import * as testSecurityDefinitionEmptySchema from './security-broken-empty-schema.json'
import * as testSecurityDefinitionNoSchema from './security-broken-no-schema.json'
import * as testSecurityDefinition from './security.json'
import {
  OpenAPIDefinition,
  ReconcileAPIGWLambda,
} from '../src/api-gw-reconciler.APIGWReconcilerLambda'
import { DEFAULT_HEADER_SCHEMA } from '../src/constants'

const headerSchema = DEFAULT_HEADER_SCHEMA as OpenAPIDefinition

test('should merge be successful', () => {
  const r = new ReconcileAPIGWLambda()

  const testDefinitions = [testIamDefinition, testKmsDefinition] as OpenAPIDefinition[]
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema, testDefinitions)

  expect(mergedDefinition.paths['iam/public-keys']).toBeDefined()
  expect(mergedDefinition.paths['kms/keys/{id}/sign-jwt']).toBeDefined()
  expect(mergedDefinition.components!.schemas).toBeDefined()

  expect(mergedDefinition.components!.schemas!['iamServiceErrorResponse']).toBeDefined()
  
  expect(mergedDefinition).toBeDefined()
  expect(mergedDefinition['x-tagGroups']).toEqual([
    {
      name: 'Acme IAM',
      tags: ['iam', 'sts', 'projects', 'policies'],
    },
    {
      name: "Acme Key Management Service",
      tags: ['seed', 'key'],
    }
  ]);

})

test('should merge only first security schema', () => {
  const r = new ReconcileAPIGWLambda()

  const testDefinitions = [testIamSecDefinition] as OpenAPIDefinition[]
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema,testDefinitions)

  expect(mergedDefinition).toBeDefined()
  expect(mergedDefinition.components?.securitySchemes).toBeDefined()
  expect(mergedDefinition.components?.securitySchemes?.UserTokenAuth).toBeDefined()
  expect(mergedDefinition.components?.securitySchemes?.ProjectTokenAuth).toBeDefined()
  expect(mergedDefinition.components?.securitySchemes?.WrongProjectTokenAuth).toBeUndefined()
})

test('should merge response template for BAD_REQUEST', () => {
  const r = new ReconcileAPIGWLambda()

  // The IAM definition carries the gateway responses, and it is the security definition (iam/openapi.json).
  const testDefinitions = [testKmsDefinition] as OpenAPIDefinition[]
  const mergedDefinition = r.merge(testIamTemplatesDefinition as OpenAPIDefinition, headerSchema, testDefinitions)

  expect(mergedDefinition).toBeDefined()
  expect(mergedDefinition['x-amazon-apigateway-gateway-responses']).toBeDefined()
  expect(mergedDefinition['x-amazon-apigateway-gateway-responses'].ACCESS_DENIED).toBeDefined()
  expect(mergedDefinition['x-amazon-apigateway-gateway-responses'].UNAUTHORIZED).toBeDefined()
})

/** A plain copy of a JSON fixture (a namespace import also carries a `default` key). */
const copyOf = (fixture: object): Record<string, any> => {
  const copy = JSON.parse(JSON.stringify(fixture))
  delete copy.default
  return copy
}

/** A logger whose calls a test can read. */
const stubLogger = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })

test('should ignore API-wide extensions in a service definition', () => {
  const logger = stubLogger()
  const r = new ReconcileAPIGWLambda(logger as any)

  const service = {
    ...copyOf(testKmsDefinition),
    'x-amazon-apigateway-policy': {
      Version: '2012-10-17',
      Statement: [{ Effect: 'Allow', Principal: '*', Action: 'execute-api:Invoke', Resource: '*' }],
    },
    'x-amazon-apigateway-gateway-responses': { ACCESS_DENIED: { statusCode: 200 } },
    'x-amazon-apigateway-binary-media-types': ['*/*'],
  } as unknown as OpenAPIDefinition
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema, [service]) as any

  expect(mergedDefinition['x-amazon-apigateway-policy']).toBeUndefined()
  expect(mergedDefinition['x-amazon-apigateway-binary-media-types']).toBeUndefined()
  expect(mergedDefinition['x-amazon-apigateway-gateway-responses'].ACCESS_DENIED).toBeUndefined()
  // The service keeps its own paths and the extensions on its own operations.
  expect(mergedDefinition.paths['kms/keys/{id}/sign-jwt'].post['x-amazon-apigateway-integration']).toBeDefined()
  // An operator can see which service sent them.
  expect(logger.warn).toHaveBeenCalledWith(
    'Ignoring API-wide settings in a service definition',
    expect.objectContaining({
      pathPrefix: 'kms',
      dropped: expect.arrayContaining([
        'x-amazon-apigateway-policy',
        'x-amazon-apigateway-gateway-responses',
        'x-amazon-apigateway-binary-media-types',
      ]),
    }),
  )
})

test('should ignore servers and the default security requirement of a service definition', () => {
  const r = new ReconcileAPIGWLambda(stubLogger() as any)

  const service = {
    ...copyOf(testKmsDefinition),
    servers: [{ url: '/x', 'x-amazon-apigateway-endpoint-configuration': { disableExecuteApiEndpoint: true } }],
    security: [{ UserTokenAuth: [] }],
  } as unknown as OpenAPIDefinition
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema, [service]) as any

  expect(JSON.stringify(mergedDefinition.servers ?? [])).not.toContain('x-amazon-apigateway-endpoint-configuration')
  expect(mergedDefinition.security).toBeUndefined()
})

test('should apply a service default security requirement to its own operations only', () => {
  const r = new ReconcileAPIGWLambda(stubLogger() as any)

  const kms = copyOf(testKmsDefinition)
  delete kms.paths['/keys/{id}/sign-jwt'].post.security
  kms.security = [{ UserTokenAuth: [] }]
  const iam = copyOf(testIamDefinition)
  delete iam.security
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema, [
    kms,
    iam,
  ] as unknown as OpenAPIDefinition[]) as any

  // The KMS operation without its own requirement keeps the KMS default.
  expect(mergedDefinition.paths['kms/keys/{id}/sign-jwt'].post.security).toEqual([{ UserTokenAuth: [] }])
  // The IAM operation without one gets nothing from KMS.
  expect(mergedDefinition.security).toBeUndefined()
  expect(mergedDefinition.paths['iam/public-keys'].get.security).toBeUndefined()
})

test('should drop an operation reference to a request validator the merged definition does not define', () => {
  const logger = stubLogger()
  const r = new ReconcileAPIGWLambda(logger as any)

  const kms = copyOf(testKmsDefinition)
  kms.paths['/keys/{id}/sign-jwt'].post['x-amazon-apigateway-request-validator'] = 'kmsOnly'
  kms.paths['/seeds'].post['x-amazon-apigateway-request-validator'] = 'basic'
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema, [
    kms,
  ] as unknown as OpenAPIDefinition[]) as any

  expect(mergedDefinition.paths['kms/keys/{id}/sign-jwt'].post['x-amazon-apigateway-request-validator']).toBeUndefined()
  // A name the security definition defines stays.
  expect(mergedDefinition.paths['kms/seeds'].post['x-amazon-apigateway-request-validator']).toEqual('basic')
  expect(logger.warn).toHaveBeenCalledWith(
    'Ignoring unknown request validator names on operations',
    expect.objectContaining({ paths: ['kms/keys/{id}/sign-jwt'] }),
  )
})

test('should not warn about a service definition that sets only its own keys', () => {
  const logger = stubLogger()
  const r = new ReconcileAPIGWLambda(logger as any)

  const kms = copyOf(testKmsDefinition)
  delete kms.servers
  r.merge(testSecurityDefinition as OpenAPIDefinition, headerSchema, [kms] as unknown as OpenAPIDefinition[])

  expect(logger.warn).not.toHaveBeenCalled()
})

test('should keep API-wide extensions from the header definition', () => {
  const r = new ReconcileAPIGWLambda()

  const policy = { Version: '2012-10-17', Statement: [] }
  const header = { ...headerSchema, 'x-amazon-apigateway-policy': policy } as unknown as OpenAPIDefinition
  const mergedDefinition = r.merge(testSecurityDefinition as OpenAPIDefinition, header, [
    testKmsDefinition as OpenAPIDefinition,
  ]) as any

  expect(mergedDefinition['x-amazon-apigateway-policy']).toEqual(policy)
})

test('should merge be unsuccessful on conflicting components', () => {
  const r = new ReconcileAPIGWLambda()

  const testDefinitions = [testIamDefinition, testIamDefinition] as OpenAPIDefinition[]
  const exercise = () =>
    r.merge(testSecurityDefinitionNoSchema as OpenAPIDefinition, headerSchema, testDefinitions)

  assert.throws(exercise, Error)
})

test('should merge be unsuccessful on empty security schema', () => {
  const r = new ReconcileAPIGWLambda()

  const testDefinitions = [testIamDefinition, testIamDefinition] as OpenAPIDefinition[]
  const exercise = () =>
    r.merge(testSecurityDefinitionEmptySchema as OpenAPIDefinition, headerSchema, testDefinitions)

  assert.throws(exercise, Error)
})
