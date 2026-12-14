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
        background: '#ffffff',
        border: '1px solid #dbeafe',
        borderTop: '3px solid #2563eb',
        borderRadius: 12,
        padding: '13px 18px',
        marginBottom: 14,
        boxShadow: '0 2px 10px rgba(37, 99, 235, 0.06)',
      }}
    >
      <Flex justify="space-between" align="center" wrap="wrap" gap={12}>
        <Flex align="center" gap={12}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)',
              color: '#ffffff',
              fontSize: 18,
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)',
              flexShrink: 0,
            }}
          >
            {icon || <StopOutlined />}
          </div>
          <div>
            <Title level={4} style={{ margin: 0, fontSize: 16.5, fontWeight: 700, color: '#0f172a', lineHeight: 1.3 }}>
              {title}
            </Title>
            {(subTitle || subtitle) && (
              <Text style={{ fontSize: 12, color: '#64748b' }}>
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
