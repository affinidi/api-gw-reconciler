import { S3Client } from '@aws-sdk/client-s3'
import { ReconcileAPIGWLambda } from '../src/api-gw-reconciler.APIGWReconcilerLambda'
import { DEFAULT_OPENAPI_INFO_METADATA_KEY } from '../src/constants'

const lambdaServing = (definition: object) =>
  new ReconcileAPIGWLambda(undefined, {
    send: async () => ({ Body: { transformToString: async () => JSON.stringify(definition) } }),
  } as unknown as S3Client)

const definitionFor = (pathPrefix: string) => ({
  openapi: '3.0.1',
  info: { title: 'service', version: '1.0.0', [DEFAULT_OPENAPI_INFO_METADATA_KEY]: { pathPrefix } },
  paths: {},
})

describe('service definition prefixes', () => {
  test('accepts a definition whose path prefix matches its key prefix', async () => {
    const definition = definitionFor('abc')
    await expect(lambdaServing(definition).retrieveOpenAPIDefinition({ Key: 'abc/openapi.json' })).resolves.toEqual(
      definition,
    )
  })

  test('refuses a key prefix that is not alphanumeric', async () => {
    await expect(
      lambdaServing(definitionFor('abc')).retrieveOpenAPIDefinition({ Key: 'abc-x/openapi.json' }),
    ).rejects.toThrow('not AlphaNumeric')
  })

  test('refuses a path prefix that is not alphanumeric', async () => {
    await expect(
      lambdaServing(definitionFor('ab-')).retrieveOpenAPIDefinition({ Key: 'ab-x/openapi.json' }),
    ).rejects.toThrow('not AlphaNumeric')
  })
})
