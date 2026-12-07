// The HTTP words the server speaks to the browser, the upstreams and the sign-in provider.

/** The statuses the server sends that `@cubicecho/server-kit`'s `HttpStatus` doesn't name. */
export const ExtraHttpStatus = {
  NoContent: 204,
  Unauthorized: 401,
  BadGateway: 502,
  GatewayTimeout: 504,
} as const;

/** One of {@link ExtraHttpStatus}'s values. */
export type ExtraHttpStatus = (typeof ExtraHttpStatus)[keyof typeof ExtraHttpStatus];

/** The HTTP methods the server answers and sends with. */
export const HttpMethod = { Get: 'GET', Post: 'POST' } as const;

/** One of {@link HttpMethod}'s values. */
export type HttpMethod = (typeof HttpMethod)[keyof typeof HttpMethod];

/** The media types the server sends and asks for. */
export const MediaType = {
  Json: 'application/json',
  /** GraphQL over HTTP's own answer type. */
  GraphqlResponse: 'application/graphql-response+json',
  /** Server-sent events: how a subscription is streamed. */
  EventStream: 'text/event-stream',
  /** A form: how the provider's token endpoint is posted to. */
  FormUrlEncoded: 'application/x-www-form-urlencoded',
} as const;

/** One of {@link MediaType}'s values. */
export type MediaType = (typeof MediaType)[keyof typeof MediaType];

/** The URL schemes the server takes, as `URL.protocol` spells them. */
export const UrlProtocol = { Http: 'http:', Https: 'https:' } as const;

/** One of {@link UrlProtocol}'s values. */
export type UrlProtocol = (typeof UrlProtocol)[keyof typeof UrlProtocol];
