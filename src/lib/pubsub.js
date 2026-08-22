const { PubSub } = require('graphql-subscriptions');

// Single shared PubSub instance for the process. For a multi-instance
// deployment (more than one Node process behind a load balancer), swap this
// for graphql-redis-subscriptions or an AppSync-managed pubsub so events fan
// out across instances.
const pubsub = new PubSub();

module.exports = { pubsub };
