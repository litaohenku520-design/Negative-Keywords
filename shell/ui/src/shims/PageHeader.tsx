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
        position: 'relative',
        overflow: 'hidden',
        background: 'linear-gradient(135deg, rgba(10, 19, 38, 0.92) 0%, rgba(14, 26, 52, 0.84) 100%)',
        border: '1px solid rgba(56, 189, 248, 0.24)',
        borderRadius: 12,
        padding: '14px 18px',
        marginBottom: 14,
        boxShadow: '0 8px 28px -10px rgba(0, 212, 255, 0.2), inset 0 1px 0 rgba(125, 211, 252, 0.16)',
        backdropFilter: 'blur(12px)',
      }}
    >
      <div
        aria-hidden
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          background: 'linear-gradient(90deg, rgba(0,212,255,0) 0%, #00d4ff 25%, #6366f1 70%, rgba(99,102,241,0) 100%)',
          opacity: 0.85,
        }}
      />
      <Flex justify="space-between" align="center" wrap="wrap" gap={12}>
        <Flex align="center" gap={12}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #00c6ff 0%, #3b82f6 52%, #6366f1 100%)',
              color: '#04101e',
              fontSize: 18,
              boxShadow: '0 0 18px rgba(0, 212, 255, 0.42), inset 0 1px 1px rgba(255, 255, 255, 0.5)',
              flexShrink: 0,
            }}
          >
            {icon || <StopOutlined />}
          </div>
          <div>
            <Title level={4} style={{ margin: 0, fontSize: 16.5, fontWeight: 700, letterSpacing: '0.01em', lineHeight: 1.3, color: '#e6f1ff' }}>
              {title}
            </Title>
            {(subTitle || subtitle) && (
              <Text style={{ fontSize: 12, color: '#8ba3c7', letterSpacing: '0.01em' }}>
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
