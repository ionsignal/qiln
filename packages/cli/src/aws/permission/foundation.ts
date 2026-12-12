import { allow, render, scope, type Conditions, type Statement } from './statement'

/**
 * This document prepares networking authority across all commercial AWS
 * regions, not a launch or removal request. The deployment region recorded by
 * Qiln is an execution gate, not an IAM boundary. Deleting VPCs, subnets,
 * internet gateways, route tables, and security groups is limited to resources
 * tagged for this operator, and VPC deletion additionally requires the
 * managed-by and deployment tags, so the deployment record remains the
 * per-deployment gate.
 */
export function foundationPolicy(accountId: string): string {
  const { principal, resource, requested, owned } = scope(accountId)
  const vpcTags = (prefix: 'aws:RequestTag' | 'ec2:ResourceTag'): Conditions => ({
    StringEquals: {
      [`${prefix}/qiln:operator`]: principal,
      [`${prefix}/qiln:managed-by`]: 'qiln-cli',
    },
    StringLike: {
      [`${prefix}/qiln:deployment`]: '?*',
    },
  })
  const vpcRequested = vpcTags('aws:RequestTag')
  const vpcOwned = vpcTags('ec2:ResourceTag')
  const creationActions = [
    'CreateVpc',
    'CreateSubnet',
    'CreateInternetGateway',
    'CreateRouteTable',
    'CreateSecurityGroup',
  ]
  const ruleActions = ['AuthorizeSecurityGroupIngress', 'AuthorizeSecurityGroupEgress']
  const createdResources = [
    'vpc',
    'subnet',
    'internet-gateway',
    'route-table',
    'security-group',
    'security-group-rule',
  ].map(resource)
  const statements: Statement[] = [
    allow(
      [
        'DescribeRegions',
        'DescribeAvailabilityZones',
        'DescribeImages',
        'DescribeInstanceTypes',
        'DescribeInstanceTypeOfferings',
        'DescribeInstances',
        'DescribeInstanceStatus',
        'DescribeInstanceAttribute',
        'DescribeVpcs',
        'DescribeVpcAttribute',
        'DescribeSubnets',
        'DescribeRouteTables',
        'DescribeInternetGateways',
        'DescribeSecurityGroups',
        'DescribeSecurityGroupRules',
        'DescribeNetworkInterfaces',
        'DescribeVolumes',
        'DescribeAddresses',
        'DescribeKeyPairs',
      ],
      '*',
    ),
    allow(['CreateVpc'], resource('vpc'), vpcRequested),
    allow(['DeleteVpc'], resource('vpc'), vpcOwned),
    allow(
      creationActions.filter(action => action !== 'CreateVpc'),
      ['subnet', 'internet-gateway', 'route-table', 'security-group'].map(resource),
      requested,
    ),
    allow(
      [
        'CreateSubnet',
        'CreateRouteTable',
        'CreateSecurityGroup',
        'AttachInternetGateway',
        'ModifyVpcAttribute',
        'ModifySubnetAttribute',
        'CreateRoute',
        ...ruleActions,
        'RevokeSecurityGroupIngress',
        'RevokeSecurityGroupEgress',
        'DetachInternetGateway',
        'DeleteSubnet',
        'DeleteInternetGateway',
        'DeleteRouteTable',
        'DeleteSecurityGroup',
      ],
      ['vpc', 'subnet', 'internet-gateway', 'route-table', 'security-group'].map(resource),
      owned,
    ),
    allow(['AssociateRouteTable', 'DisassociateRouteTable'], [resource('route-table'), resource('subnet')], owned),
    allow(ruleActions, resource('security-group-rule'), requested),
    allow(['CreateTags'], createdResources, {
      StringEquals: {
        ...requested.StringEquals,
        'ec2:CreateAction': [...creationActions, ...ruleActions],
      },
    }),
  ]
  return render(statements)
}
