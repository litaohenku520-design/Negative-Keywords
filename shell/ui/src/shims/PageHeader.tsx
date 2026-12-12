import React from 'react';
import { Flex, Typography, Space } from 'antd';
import { StopOutlined } from '@ant-design/icons';

const { Title, Text } = Typography;

export default function PageHeader({
  title,
  subTitle,
  subtitle,
  extra,
  icon,
}: {
  title?: React.ReactNode;
  subTitle?: React.ReactNode;
  subtitle?: React.ReactNode;
  extra?: React.ReactNode;
  icon?: React.ReactNode;
  [k: string]: any;
}) {
  return (
    <div
      className="da-page-header"
      style={{
        background: 'var(--neg-surface)',
        border: '1px solid var(--neg-border)',
        borderRadius: 14,
        padding: '14px 18px',
        marginBottom: 14,
        boxShadow: 'var(--da-shadow-sm)',
      }}
    >
      <Flex justify="space-between" align="center" wrap="wrap" gap={12}>
        <Flex align="center" gap={12}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 11,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
              color: '#ffffff',
              fontSize: 18,
              boxShadow: '0 6px 14px -3px rgba(37, 99, 235, 0.35)',
              flexShrink: 0,
            }}
          >
            {icon || <StopOutlined />}
          </div>
          <div>
            <Title level={4} style={{ margin: 0, fontSize: 16.5, fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.3 }}>
              {title}
            </Title>
            {(subTitle || subtitle) && (
              <Text type="secondary" style={{ fontSize: 12, letterSpacing: '0.005em' }}>
                {subTitle || subtitle}
              </Text>
            )}
          </div>
        </Flex>
        {extra && <Space wrap size={8}>{extra}</Space>}
      </Flex>
    </div>
  );
}
